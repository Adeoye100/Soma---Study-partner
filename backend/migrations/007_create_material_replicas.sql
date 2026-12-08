-- Migration: Create material_replicas table for compressed database replicas
-- Stores gzip-compressed study material text replicas while full uploaded files
-- live in the user's browser storage (IndexedDB).
-- Uses TEXT user_id so both Clerk user IDs (user_...) and Supabase UUIDs work cleanly.

BEGIN;

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS public.material_replicas (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             TEXT NOT NULL,
  file_name           TEXT NOT NULL,
  mime_type           TEXT NOT NULL,
  original_file_size  BIGINT NOT NULL DEFAULT 0 CHECK (original_file_size >= 0),
  uncompressed_bytes  INTEGER NOT NULL DEFAULT 0 CHECK (uncompressed_bytes >= 0 AND uncompressed_bytes <= 5242880),
  compressed_bytes    INTEGER NOT NULL DEFAULT 0 CHECK (compressed_bytes >= 0 AND compressed_bytes <= 5242880),
  encoding            TEXT NOT NULL DEFAULT 'gzip-base64',
  content_sha256      TEXT NOT NULL,
  preview             TEXT,
  compressed_content  TEXT NOT NULL,
  metadata            JSONB NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT material_replicas_user_sha_unique UNIQUE (user_id, content_sha256)
);

CREATE INDEX IF NOT EXISTS idx_material_replicas_user_created
  ON public.material_replicas (user_id, created_at DESC);

ALTER TABLE public.material_replicas ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'material_replicas' AND policyname = 'material_replicas_owner_all'
  ) THEN
    CREATE POLICY "material_replicas_owner_all" ON public.material_replicas
      FOR ALL
      USING (auth.uid()::text = user_id)
      WITH CHECK (auth.uid()::text = user_id);
  END IF;
END $$;

DROP TRIGGER IF EXISTS material_replicas_updated_at ON public.material_replicas;
CREATE TRIGGER material_replicas_updated_at
  BEFORE UPDATE ON public.material_replicas
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

NOTIFY pgrst, 'reload schema';

COMMIT;
