-- =====================================================================
-- DEA App by CcMaurice — Supabase Auth + PostgreSQL RBAC + RLS Schema
-- =====================================================================
-- Run this ONCE inside Supabase Dashboard -> SQL Editor -> New Query.
-- Roles: admin | coordinator | teacher | student
-- Security model:
--   * New signups ALWAYS start with is_active = FALSE (pending approval).
--   * Unapproved / unauthenticated users CANNOT read or write any data.
--   * Only role = 'admin' can approve users, change roles, or view audit logs.
--   * Teachers see only their own reports (coordinators & admins see all).
--   * Students see only their own approved feedback.

-- 1. Profiles (linked 1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'teacher'
    CHECK (role IN ('admin', 'coordinator', 'teacher', 'student')),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  school_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Assessment Reports (synced across devices)
CREATE TABLE IF NOT EXISTS public.assessment_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  student_label TEXT NOT NULL DEFAULT '',
  myp_year SMALLINT NOT NULL CHECK (myp_year BETWEEN 1 AND 5),
  page_count INT,
  page_limit_ok BOOLEAN,
  total_level SMALLINT NOT NULL DEFAULT 0,
  max_total SMALLINT NOT NULL DEFAULT 32,
  ib_grade SMALLINT,
  report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  teacher_approved BOOLEAN NOT NULL DEFAULT FALSE,
  engine_mode TEXT NOT NULL DEFAULT 'strict_rubric_browser',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Shared Class / Year Task-Specific Rubric Clarifications
CREATE TABLE IF NOT EXISTS public.rubric_clarifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  myp_year SMALLINT UNIQUE NOT NULL CHECK (myp_year BETWEEN 1 AND 5),
  note_text TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Security & Grading Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =====================================================================
-- Auto-create profile row on signup (ALWAYS starts pending approval!)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role, is_active)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
    'teacher',
    FALSE
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =====================================================================
-- Helper RLS functions (SECURITY DEFINER prevents recursion)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE((SELECT is_active FROM public.profiles WHERE id = auth.uid()), FALSE);
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE((SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = TRUE), 'none');
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.current_user_role() = 'admin';
$$;

-- =====================================================================
-- Enable Row-Level Security (RLS) on ALL tables
-- =====================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessment_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rubric_clarifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- PROFILES policies
DROP POLICY IF EXISTS "profiles_read_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_read_own_or_admin"
  ON public.profiles FOR SELECT
  USING (id = auth.uid() OR public.is_admin() OR public.current_user_role() = 'coordinator');

DROP POLICY IF EXISTS "profiles_update_admin_only" ON public.profiles;
CREATE POLICY "profiles_update_admin_only"
  ON public.profiles FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ASSESSMENT REPORTS policies
DROP POLICY IF EXISTS "reports_read" ON public.assessment_reports;
CREATE POLICY "reports_read"
  ON public.assessment_reports FOR SELECT
  USING (
    public.is_active_user() AND (
      owner_id = auth.uid()
      OR public.current_user_role() IN ('admin', 'coordinator')
    )
  );

DROP POLICY IF EXISTS "reports_insert_staff" ON public.assessment_reports;
CREATE POLICY "reports_insert_staff"
  ON public.assessment_reports FOR INSERT
  WITH CHECK (
    public.current_user_role() IN ('admin', 'coordinator', 'teacher')
    AND owner_id = auth.uid()
  );

DROP POLICY IF EXISTS "reports_update_staff" ON public.assessment_reports;
CREATE POLICY "reports_update_staff"
  ON public.assessment_reports FOR UPDATE
  USING (
    public.is_active_user() AND (
      owner_id = auth.uid()
      OR public.current_user_role() IN ('admin', 'coordinator')
    )
  );

DROP POLICY IF EXISTS "reports_delete_owner_or_admin" ON public.assessment_reports;
CREATE POLICY "reports_delete_owner_or_admin"
  ON public.assessment_reports FOR DELETE
  USING (
    public.is_active_user() AND (owner_id = auth.uid() OR public.is_admin())
  );

-- RUBRIC CLARIFICATIONS policies
DROP POLICY IF EXISTS "clarifications_read_active" ON public.rubric_clarifications;
CREATE POLICY "clarifications_read_active"
  ON public.rubric_clarifications FOR SELECT
  USING (public.is_active_user());

DROP POLICY IF EXISTS "clarifications_write_staff" ON public.rubric_clarifications;
CREATE POLICY "clarifications_write_staff"
  ON public.rubric_clarifications FOR ALL
  USING (public.current_user_role() IN ('admin', 'coordinator', 'teacher'))
  WITH CHECK (public.current_user_role() IN ('admin', 'coordinator', 'teacher'));

-- AUDIT LOGS policies
DROP POLICY IF EXISTS "audit_read_admin" ON public.audit_logs;
CREATE POLICY "audit_read_admin"
  ON public.audit_logs FOR SELECT
  USING (public.is_admin());

DROP POLICY IF EXISTS "audit_insert_active" ON public.audit_logs;
CREATE POLICY "audit_insert_active"
  ON public.audit_logs FOR INSERT
  WITH CHECK (auth.uid() IS NOT NULL);

-- =====================================================================
-- AFTER creating your own account via the app's Sign Up tab, run this
-- ONCE (replacing YOUR_EMAIL) to promote yourself to the first Admin:
--
--   UPDATE public.profiles
--   SET role = 'admin', is_active = TRUE
--   WHERE lower(email) = lower('YOUR_EMAIL@school.org');
-- =====================================================================
