-- Retire Instagram and TikTok: drop the creator's Instagram/TikTok handles and
-- follower counts from public.profiles (owner decision, 25 Oct 2026).
--
-- Applied by hand (never drizzle-kit migrate), and only AFTER the creators build
-- that no longer selects or writes these columns is published: Settings keeps only
-- X and the directory push stops sending them. Applied earlier, the previous build
-- ignores its failed profiles read and skips every directory push as "creator not
-- found", and its social save fails. Safe to re-run.
--
-- No CASCADE: a dependant that pg_depend tracks (view, policy, constraint) makes
-- the DROP fail and nothing changes. pg_depend does not see function bodies, so
-- step 1 refuses to run while any function still names one of the columns. The
-- column-level SELECT grant of supabase/migrations/20260726172635 is stored on the
-- columns and goes with them; the stored handles and counts are deleted.
--
-- Preflight (read-only, as postgres), both expect 0 rows:
--   SELECT n.nspname, p.proname FROM pg_proc p
--     JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE p.prosrc ~* '(instagram|tiktok)_(handle|followers)';
--   SELECT d.classid::regclass, d.objid, d.deptype FROM pg_depend d
--     JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
--    WHERE d.refobjid = 'public.profiles'::regclass
--      AND a.attname IN ('instagram_handle', 'tiktok_handle',
--                        'instagram_followers', 'tiktok_followers');
--
-- Manual verification (as postgres):
--   SELECT column_name FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'profiles'
--      AND column_name IN ('instagram_handle', 'tiktok_handle',
--                          'instagram_followers', 'tiktok_followers');  -- expect 0 rows
--   Then save a profile in Settings: the next row in public.directory_sync_log
--   has status_code 200.

-- 1. Refuse while a function body still names one of the columns.
DO $$
DECLARE
  v_functions text;
BEGIN
  SELECT string_agg(format('%I.%I', n.nspname, p.proname), ', ')
    INTO v_functions
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.prosrc ~* '(instagram|tiktok)_(handle|followers)';
  IF v_functions IS NOT NULL THEN
    RAISE EXCEPTION 'profiles Instagram/TikTok columns are still used by: %', v_functions;
  END IF;
END;
$$;

-- 2. Drop the columns.
ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS instagram_handle,
  DROP COLUMN IF EXISTS tiktok_handle,
  DROP COLUMN IF EXISTS instagram_followers,
  DROP COLUMN IF EXISTS tiktok_followers;

NOTIFY pgrst, 'reload schema';
