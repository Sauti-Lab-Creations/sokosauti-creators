-- Premium lifecycle, step 2: apply right AFTER the app build that uses
-- premium_subscriptions is published (0010 must already be applied). From here on the
-- live premium_subscriptions row is the only thing that decides Premium.
-- Applied any earlier, the previous app build can no longer activate a payment
-- (activate_paid_grant is revoked below). Safe to re-run.

-- 1. premium_grants is a ledger now; it no longer writes profiles. The function stays
--    (unused, no grants) so a rollback can re-attach it.
DROP TRIGGER IF EXISTS trg_sync_profile_from_grant ON public.premium_grants;

-- 2. Legacy RPCs that bypass the lifecycle: nothing in the app calls them any more.
--    claim_beta50_slot handed any signed-in creator a free year straight into profiles.
DO $$
BEGIN
  IF to_regprocedure('public.activate_paid_grant(uuid,text,integer,text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.activate_paid_grant(uuid, text, integer, text)
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;
  IF to_regprocedure('public.cancel_premium(uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.cancel_premium(uuid)
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;
  IF to_regprocedure('public.claim_beta50_slot(uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.claim_beta50_slot(uuid)
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;
  IF to_regprocedure('public.sync_profile_from_grant()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.sync_profile_from_grant()
      FROM PUBLIC, anon, authenticated, service_role;
  END IF;
END;
$$;

-- 3. The launch terms end with the launch: from now on a creator without a row simply
--    gets a Free row (SokoSauti's ensure_free_subscription).
CREATE OR REPLACE FUNCTION public.ensure_premium_row(_user_id uuid)
RETURNS public.premium_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  s public.premium_subscriptions%ROWTYPE;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'ensure_premium_row: _user_id is required';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_user_id::text || ':premium:live', 0));
  SELECT * INTO s FROM public.premium_subscriptions WHERE user_id = _user_id AND environment = 'live';
  IF FOUND THEN
    RETURN s;
  END IF;
  INSERT INTO public.premium_subscriptions (user_id, environment, plan, status)
  VALUES (_user_id, 'live', 'free', 'active')
  ON CONFLICT (user_id, environment) DO NOTHING;
  SELECT * INTO s FROM public.premium_subscriptions WHERE user_id = _user_id AND environment = 'live';
  RETURN s;
END;
$$;
ALTER FUNCTION public.ensure_premium_row(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.ensure_premium_row(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_premium_row(uuid) TO service_role;

-- 4. Catch the creators the previous build activated between 0010 and the publish
--    (same launch rule; existing rows are never shortened or rewritten). Legacy grants
--    only: profiles.is_premium was trusted once, by 0010's launch call, and a payment
--    the trigger already added to a lifecycle row is claimed ('legacy_window') and
--    skipped.
SELECT public.backfill_premium_subscriptions(_user_id => NULL, _include_flag_holders => false);

-- 5. Re-mirror every live row: after 0010 ran, the previous build still wrote profiles
--    directly (activate_paid_grant) and through the legacy grant trigger, which may
--    have shortened premium_expires_at.
SELECT count(*) FILTER (WHERE public.apply_premium_to_profile(user_id)) AS profiles_resynced
  FROM public.premium_subscriptions
 WHERE environment = 'live';
