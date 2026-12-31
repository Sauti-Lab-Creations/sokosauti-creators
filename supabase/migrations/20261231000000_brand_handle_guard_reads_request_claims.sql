-- The brand handle guard reads the caller's role the way today's Data API gives it.
--
-- The baseline (20261107000000_baseline_from_lovable.sql) has one function that asks "is this the
-- service role?" by reading one setting only, request.jwt.claim.role, and refuses when the answer is
-- no: public.protect_brand_profile_handle, the trigger that keeps a linked brand's username as
-- SokoSauti set it. The Data API (PostgREST) stopped setting request.jwt.claim.role in version 12
-- (December 2023). It now gives the whole token as one JSON value in request.jwt.claims and nothing
-- else. On the new database the function therefore never sees the service role. The server's own
-- update at brand sign-in (src/lib/brand-auth.functions.ts) is refused with "Brand usernames are
-- managed on SokoSauti.com" as soon as the brand's username differs from the profile's handle, for
-- example after a rename on SokoSauti. That brand can then not sign in.
--
-- This file replaces the function as a whole. The body is the baseline's text with one change: the
-- line that reads the role. Nothing else is different: same SECURITY DEFINER, same search_path, same
-- owner (CREATE OR REPLACE keeps it), same grants (kept, and stated again below).
--
-- THE RULE. The caller is the service role only when
--   1. at least one of the two settings names a role, and
--   2. every setting that names a role says service_role.
-- request.jwt.claims is what the Data API sets from the checked token. request.jwt.claim.role is the
-- older setting, still read so that a database session that sets it by hand keeps working. A caller
-- whose token says authenticated or anon is never taken for the service role, whatever the older
-- setting holds. A session with neither setting (the SQL editor, a scheduled job, the data copy) is
-- not the service role, exactly as before. Text in request.jwt.claims that is not JSON is an error,
-- which refuses the statement.
--
-- The two other functions of the baseline that read the older setting are not changed:
-- protect_profile_sensitive_fields and protect_profile_sensitive_insert. They run with the caller's
-- own rights and also let the database roles postgres, supabase_admin and service_role through
-- (current_user). The Data API runs the service role's calls as the database role service_role, so
-- those two already do the right thing on the new database.
--
-- Safe to run again: the first block checks that the function exists, then CREATE OR REPLACE and the
-- baseline's own grants. It writes no rows and changes no table, trigger or policy.
-- Proof on a local PostgreSQL 16: part D of scripts/verify-baseline/run.sh (see its README).
--
-- HOW TO APPLY (the new database; any time after the baseline, before the app is switched over)
--   supabase db push --dry-run      It must name the files that are not applied yet and no other.
--   Then: supabase db push
--   Or run the file with psql (psql -v ON_ERROR_STOP=1 -1 -f <this file>), or paste it into the SQL
--   editor, and record it afterwards: supabase migration repair --status applied 20261231000000

DO $$
BEGIN
  IF to_regprocedure('public.protect_brand_profile_handle()') IS NULL THEN
    RAISE EXCEPTION 'role checks: this database does not have public.protect_brand_profile_handle(). Apply the baseline first. Nothing was changed.';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.protect_brand_profile_handle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
               nullif(current_setting('request.jwt.claim.role', true), '')) = 'service_role'
      AND coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                   nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role') = 'service_role') IS NOT TRUE
     AND TG_OP = 'UPDATE'
     AND EXISTS (SELECT 1 FROM public.brand_identities WHERE user_id = OLD.id)
     AND NEW.handle IS DISTINCT FROM OLD.handle THEN
    RAISE EXCEPTION 'Brand usernames are managed on SokoSauti.com';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.brand_identities b
    WHERE lower(b.brand_username) = lower(NEW.handle)
      AND b.user_id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'That username is reserved by a linked brand';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_brand_profile_handle() FROM PUBLIC;
GRANT ALL ON FUNCTION public.protect_brand_profile_handle() TO service_role;
