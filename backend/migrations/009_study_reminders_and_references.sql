-- ============================================================================
-- Migration 009: Study Reminder Preferences & Question Reference Metadata
-- ============================================================================
-- Idempotent and safe to run multiple times in Supabase SQL Editor or via psql.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. Add metadata JSONB column to clerk_questions so verified answer references persist cleanly
ALTER TABLE public.clerk_questions
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Daily exam study reminder preferences (post-login onboarding)
CREATE TABLE IF NOT EXISTS public.user_study_reminders (
  user_id               TEXT PRIMARY KEY,
  enabled               BOOLEAN NOT NULL DEFAULT true,
  reminder_time         TEXT NOT NULL DEFAULT '19:00',
  timezone              TEXT NOT NULL DEFAULT 'UTC',
  days_of_week          JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb,
  email_enabled         BOOLEAN NOT NULL DEFAULT false,
  onboarding_completed  BOOLEAN NOT NULL DEFAULT false,
  last_reminded_on      TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_study_reminders_enabled
  ON public.user_study_reminders (enabled, onboarding_completed);

ALTER TABLE public.user_study_reminders ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_user_study_reminders_updated_at ON public.user_study_reminders;
CREATE TRIGGER trg_user_study_reminders_updated_at
  BEFORE UPDATE ON public.user_study_reminders
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();
