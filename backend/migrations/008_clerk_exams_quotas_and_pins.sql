-- Migration: Durable Postgres persistence for Clerk exams, questions, sessions, results,
-- atomic daily exam quotas, and Knowledge Vault pinned questions.
-- Uses TEXT user_id so Clerk string IDs (user_...) and Supabase UUIDs both work cleanly.

BEGIN;

-- 1. Clerk-compatible exams table
CREATE TABLE IF NOT EXISTS public.clerk_exams (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         TEXT NOT NULL,
  title           TEXT NOT NULL,
  description     TEXT,
  type            TEXT NOT NULL DEFAULT 'OBJECTIVE',
  difficulty      TEXT NOT NULL DEFAULT 'medium',
  num_questions   INTEGER NOT NULL DEFAULT 10,
  time_limit      INTEGER,
  status          TEXT NOT NULL DEFAULT 'draft',
  config          JSONB NOT NULL DEFAULT '{}',
  metadata        JSONB NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clerk_exams_user_created
  ON public.clerk_exams (user_id, created_at DESC);

ALTER TABLE public.clerk_exams ENABLE ROW LEVEL SECURITY;

-- 2. Clerk-compatible questions table (stores server-side answer keys)
CREATE TABLE IF NOT EXISTS public.clerk_questions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id         UUID NOT NULL REFERENCES public.clerk_exams(id) ON DELETE CASCADE,
  user_id         TEXT,
  question_text   TEXT NOT NULL,
  question_type   TEXT NOT NULL DEFAULT 'OBJECTIVE',
  options         JSONB,
  correct_answer  TEXT NOT NULL,
  explanation     TEXT,
  difficulty      TEXT NOT NULL DEFAULT 'medium',
  topic           TEXT,
  subject         TEXT,
  order_index     INTEGER NOT NULL DEFAULT 0,
  points          INTEGER NOT NULL DEFAULT 10,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clerk_questions_exam_order
  ON public.clerk_questions (exam_id, order_index ASC);

ALTER TABLE public.clerk_questions ENABLE ROW LEVEL SECURITY;

-- 3. Clerk-compatible exam sessions table
CREATE TABLE IF NOT EXISTS public.clerk_exam_sessions (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id                 UUID NOT NULL REFERENCES public.clerk_exams(id) ON DELETE CASCADE,
  user_id                 TEXT NOT NULL,
  status                  TEXT NOT NULL DEFAULT 'in_progress',
  started_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at            TIMESTAMPTZ,
  time_taken              INTEGER,
  current_question_index  INTEGER NOT NULL DEFAULT 0,
  answers                 JSONB NOT NULL DEFAULT '[]',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clerk_exam_sessions_exam_user
  ON public.clerk_exam_sessions (exam_id, user_id);

ALTER TABLE public.clerk_exam_sessions ENABLE ROW LEVEL SECURITY;

-- 4. Clerk-compatible exam results table
CREATE TABLE IF NOT EXISTS public.clerk_exam_results (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id          UUID NOT NULL REFERENCES public.clerk_exams(id) ON DELETE CASCADE,
  user_id          TEXT NOT NULL,
  score            INTEGER NOT NULL DEFAULT 0,
  total_questions  INTEGER NOT NULL DEFAULT 0,
  correct_answers  INTEGER NOT NULL DEFAULT 0,
  percentage       INTEGER NOT NULL DEFAULT 0,
  passed           BOOLEAN NOT NULL DEFAULT false,
  time_taken       INTEGER NOT NULL DEFAULT 0,
  answers          JSONB NOT NULL DEFAULT '[]',
  feedback         TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clerk_exam_results_user_created
  ON public.clerk_exam_results (user_id, created_at DESC);

ALTER TABLE public.clerk_exam_results ENABLE ROW LEVEL SECURITY;

-- 5. Atomic distributed daily exam quotas table & RPCs
CREATE TABLE IF NOT EXISTS public.daily_exam_quotas (
  identity_key  TEXT NOT NULL,
  quota_date    DATE NOT NULL,
  used_count    INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (identity_key, quota_date)
);

ALTER TABLE public.daily_exam_quotas ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.reserve_daily_exam_quota(
  p_identity_key TEXT,
  p_quota_date   DATE,
  p_daily_limit  INTEGER
)
RETURNS TABLE(allowed BOOLEAN, used_count INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_used INTEGER;
BEGIN
  INSERT INTO public.daily_exam_quotas (identity_key, quota_date, used_count, updated_at)
  VALUES (p_identity_key, p_quota_date, 0, NOW())
  ON CONFLICT (identity_key, quota_date) DO NOTHING;

  SELECT q.used_count INTO v_used
  FROM public.daily_exam_quotas q
  WHERE q.identity_key = p_identity_key AND q.quota_date = p_quota_date
  FOR UPDATE;

  IF p_daily_limit IS NOT NULL AND v_used >= p_daily_limit THEN
    RETURN QUERY SELECT false, v_used;
    RETURN;
  END IF;

  UPDATE public.daily_exam_quotas
  SET used_count = v_used + 1,
      updated_at = NOW()
  WHERE identity_key = p_identity_key AND quota_date = p_quota_date;

  RETURN QUERY SELECT true, v_used + 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_daily_exam_quota(
  p_identity_key TEXT,
  p_quota_date   DATE
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_used INTEGER := 0;
BEGIN
  UPDATE public.daily_exam_quotas
  SET used_count = GREATEST(0, used_count - 1),
      updated_at = NOW()
  WHERE identity_key = p_identity_key AND quota_date = p_quota_date
  RETURNING used_count INTO v_used;

  RETURN COALESCE(v_used, 0);
END;
$$;

-- 6. Knowledge Vault pinned questions table (cross-device sync)
CREATE TABLE IF NOT EXISTS public.pinned_questions (
  id            TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  question      TEXT NOT NULL,
  answer        TEXT NOT NULL,
  topic         TEXT NOT NULL DEFAULT 'General',
  options       JSONB,
  source_title  TEXT,
  pinned_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pinned_questions_user_pinned
  ON public.pinned_questions (user_id, pinned_at DESC);

ALTER TABLE public.pinned_questions ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';

COMMIT;
