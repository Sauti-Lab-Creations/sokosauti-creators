-- NOT APPLIED: apply after the PR is merged (see "Apply" at the end of this header).
-- Creators cannot forge their own metrics or bypass the profile form's rules
-- (security review 20 Oct 2026, findings N2, N11 and N12).
--
-- authenticated has table-level INSERT/UPDATE on posts and profiles, so a
-- creator could write straight to the Data API, past the server functions:
--   - posts: set views and watch_* counters, which drive feed ranking and the
--     numbers brands see;
--   - profiles: set any handle (markup included; the sitemap printed it), reset
--     handle_updated_at to skip the 30-day rename limit, and set billing_email
--     (the column REVOKEs in earlier migrations do nothing while the
--     table-level grant stands).
--
-- Guard triggers (SECURITY INVOKER, like protect_profile_sensitive_fields) keep
-- those columns server-owned for every writer that is not the service role or a
-- SECURITY DEFINER function owned by postgres (increment_post_views,
-- record_watch_session, handle_new_user). Every other column still saves, so
-- no app write breaks. Safe to re-run.
--
-- Apply by hand (never drizzle-kit migrate), as one transaction: psql -v ON_ERROR_STOP=1 -1 -f
-- drizzle/migrations/0029_creator_metric_and_profile_guards.sql (or the SQL editor), after 0028.
-- Then record it in drizzle.__drizzle_migrations with created_at = 1794240400000 and hash = the
-- sha256 of this file as committed. No app change depends on it: the app writes these columns only
-- with the service role or through SECURITY DEFINER functions, and the profile form already applies
-- the same handle rule and 30-day limit.

CREATE OR REPLACE FUNCTION public.guard_post_metrics()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.views := 0;
    NEW.watch_sessions := 0;
    NEW.watch_ms := 0;
    NEW.watch_completions := 0;
    NEW.watch_skips := 0;
  ELSE
    NEW.views := OLD.views;
    NEW.watch_sessions := OLD.watch_sessions;
    NEW.watch_ms := OLD.watch_ms;
    NEW.watch_completions := OLD.watch_completions;
    NEW.watch_skips := OLD.watch_skips;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_post_metrics ON public.posts;
CREATE TRIGGER guard_post_metrics
  BEFORE INSERT OR UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_post_metrics();

CREATE OR REPLACE FUNCTION public.guard_profile_handle_and_billing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  -- billing_email is written by the server only (billing.functions.ts).
  NEW.billing_email := OLD.billing_email;

  IF NEW.handle IS DISTINCT FROM OLD.handle THEN
    -- Same rule as the profile form (account.functions.ts).
    IF NEW.handle IS NULL OR NEW.handle !~* '^[a-z0-9_]{2,40}$' THEN
      RAISE EXCEPTION 'Letters, numbers and underscores only (2 to 40)';
    END IF;
    IF OLD.handle_updated_at IS NOT NULL AND OLD.handle_updated_at > now() - interval '30 days' THEN
      RAISE EXCEPTION 'You can change your username once a month';
    END IF;
    NEW.handle_updated_at := now();
  ELSE
    NEW.handle_updated_at := OLD.handle_updated_at;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_profile_handle_and_billing ON public.profiles;
CREATE TRIGGER guard_profile_handle_and_billing
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_handle_and_billing();

REVOKE ALL ON FUNCTION public.guard_post_metrics() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_profile_handle_and_billing() FROM PUBLIC, anon, authenticated;
