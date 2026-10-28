-- Drop the legacy payment rail (owner decision, 28 Oct 2026): Paystack is the only
-- payment rail, so its table, ledger column, RPCs and allowed values go.
--
--   1. Refuse while its data is still there (the one-off data cleanup runs first).
--   2. Drop activate_pi_grant (its only caller is gone), sync_profile_from_grant (no
--      trigger since 0011) and backfill_premium_subscriptions (the launch backfill,
--      no caller since 0011). Nothing else calls them.
--   3. settle_premium_periods keeps its logic byte for byte; only one comment changes.
--   4. Refuse while any other function still names a dropped object.
--   5. Drop public.pi_payments (its policy, indexes, CHECK and FK to auth.users go
--      with it), premium_grants.pi_payment_id with its unique index, and
--      collab_escrow_state.token (written only by the old relay).
--   6. premium_grants.grant_type and premium_subscriptions.payment_method allow only
--      the remaining values; the column comments stop naming the old reference.
--
-- Applied by hand (never drizzle-kit migrate), and only AFTER the creators build
-- without the old rail is published and the data cleanup has run. Applied earlier,
-- the previous build's escrow-state upsert (it writes token) fails and the escrow
-- pushes from SokoSauti are lost. Run it as one transaction (psql -1, or the SQL
-- editor), then record it in drizzle.__drizzle_migrations (hash = sha256 of this
-- file, created_at = 1792417074287). Safe to re-run.
--
-- No CASCADE: a dependant that pg_depend tracks (view, policy, constraint) makes a
-- DROP fail and nothing changes. pg_depend does not see function bodies, so step 4
-- checks them. Locks premium_grants, premium_subscriptions, collab_escrow_state and
-- pi_payments briefly (and auth.users while the FK goes); lock_timeout keeps sign-ups
-- from queueing behind it, and a timeout changes nothing: run it again.
--
-- Preflight (read-only, as postgres), expect exactly these four functions:
--   SELECT p.oid::regprocedure FROM pg_proc p
--     JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
--      AND p.prosrc ~* '\mpi\M|pi_[a-z]|[a-z]_pi\M|pi_network|testnet|mainnet';
--   -- activate_pi_grant, backfill_premium_subscriptions, settle_premium_periods,
--   -- sync_profile_from_grant
--
-- Manual verification (as postgres), each expects 0 rows unless noted:
--   SELECT to_regclass('public.pi_payments');                              -- NULL
--   SELECT table_name, column_name FROM information_schema.columns
--    WHERE table_schema = 'public'
--      AND ((table_name = 'premium_grants' AND column_name = 'pi_payment_id')
--        OR (table_name = 'collab_escrow_state' AND column_name = 'token'));
--   SELECT p.oid::regprocedure FROM pg_proc p
--     JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND (p.proname ~ '(^|_)pi(_|$)' OR p.prosrc ~* '\mpi\M|pi_[a-z]|[a-z]_pi\M|pi_network|testnet|mainnet');
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conname IN ('premium_grants_grant_type_check',
--                      'premium_subscriptions_payment_method_check');
--   -- 2 rows: ('promo_beta50', 'paid') and ('paystack', 'promo')
--   SELECT md5(prosrc) FROM pg_proc
--    WHERE oid = 'public.settle_premium_periods(uuid)'::regprocedure;
--   -- 76b3bf13d42912028b191be7adf5f2c0
--   Then load /billing as a Premium creator: the plan card renders as before.

SET LOCAL lock_timeout = '5s';

-- 1. Refuse while the data cleanup has not run.
DO $$
DECLARE
  v_n bigint;
BEGIN
  IF to_regclass('public.pi_payments') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.pi_payments' INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION '0015: public.pi_payments still has % rows (run the data cleanup first)', v_n;
    END IF;
  END IF;

  SELECT count(*) INTO v_n FROM public.premium_grants WHERE grant_type = 'pi';
  IF v_n > 0 THEN
    RAISE EXCEPTION '0015: % premium_grants rows still use the old grant type (run the data cleanup first)', v_n;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'premium_grants'
                AND column_name = 'pi_payment_id') THEN
    EXECUTE 'SELECT count(*) FROM public.premium_grants WHERE pi_payment_id IS NOT NULL' INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION '0015: % premium_grants rows still carry an old payment id (run the data cleanup first)', v_n;
    END IF;
  END IF;

  SELECT count(*) INTO v_n FROM public.premium_subscriptions WHERE payment_method = 'pi_network';
  IF v_n > 0 THEN
    RAISE EXCEPTION '0015: % premium_subscriptions rows still use the old payment method (run the data cleanup first)', v_n;
  END IF;

  SELECT count(*) INTO v_n FROM public.payment_fulfillments WHERE provider = 'pi';
  IF v_n > 0 THEN
    RAISE EXCEPTION '0015: % payment_fulfillments rows still use the old provider (run the data cleanup first)', v_n;
  END IF;

  SELECT count(*) INTO v_n FROM public.collab_escrow_state WHERE rail IN ('pi', 'testnet', 'mainnet');
  IF v_n > 0 THEN
    RAISE EXCEPTION '0015: % collab_escrow_state rows still name the old rail (run the data cleanup first)', v_n;
  END IF;
END;
$$;

-- 2. RPCs of the old rail.
DROP FUNCTION IF EXISTS public.activate_pi_grant(uuid, text, numeric, text, timestamptz);
DROP FUNCTION IF EXISTS public.activate_pi_grant(uuid, text, numeric, text);
DROP TRIGGER IF EXISTS trg_sync_profile_from_grant ON public.premium_grants;
DROP FUNCTION IF EXISTS public.sync_profile_from_grant();
DROP FUNCTION IF EXISTS public.backfill_premium_subscriptions(uuid, boolean);
DROP FUNCTION IF EXISTS public.backfill_premium_subscriptions(uuid);

-- 3. Period settlement (cron settle-premium-periods, events.server.ts): the 0010 body
--    with one comment reworded.
CREATE OR REPLACE FUNCTION public.settle_premium_periods(_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_ended_now integer := 0;
  v_ended_grace integer := 0;
BEGIN
  -- Ends now: one-off payers (mobile money, bank, promo), scheduled moves to
  -- Free, and declined renewals. A later successful charge re-activates via
  -- charge.success.
  UPDATE public.premium_subscriptions
     SET previous_plan = plan,
         previous_plan_ended_at = COALESCE(current_period_end, expires_at),
         plan = 'free',
         status = 'active',
         expires_at = NULL,
         current_period_start = NULL,
         current_period_end = NULL,
         billing_interval = NULL,
         auto_renew = false,
         cancel_at_period_end = false,
         paystack_next_payment_date = NULL,
         pending_effective_at = NULL,
         pending_plan = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_plan END,
         pending_billing = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_billing END,
         pending_requested_at = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_requested_at END,
         updated_at = now()
   WHERE environment = 'live'
     AND plan = 'premium'
     AND status IN ('active', 'past_due', 'canceled')
     AND (_user_id IS NULL OR user_id = _user_id)
     AND COALESCE(current_period_end, expires_at) <= now()
     AND (pending_plan = 'free'
          OR status = 'past_due'
          OR payment_failed_at IS NOT NULL
          OR auto_renew = false);
  GET DIAGNOSTICS v_ended_now = ROW_COUNT;

  -- Grace: Paystack was expected to charge (a card renewal, or the start-dated
  -- subscription of a scheduled yearly -> monthly change) and nothing arrived in 7 days.
  UPDATE public.premium_subscriptions
     SET previous_plan = plan,
         previous_plan_ended_at = COALESCE(current_period_end, expires_at),
         plan = 'free',
         status = 'active',
         expires_at = NULL,
         current_period_start = NULL,
         current_period_end = NULL,
         billing_interval = NULL,
         auto_renew = false,
         cancel_at_period_end = false,
         paystack_next_payment_date = NULL,
         pending_effective_at = NULL,
         pending_plan = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_plan END,
         pending_billing = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_billing END,
         pending_requested_at = CASE WHEN pending_plan = 'free' THEN NULL ELSE pending_requested_at END,
         updated_at = now()
   WHERE environment = 'live'
     AND plan = 'premium'
     AND status = 'active'
     AND (_user_id IS NULL OR user_id = _user_id)
     AND auto_renew = true
     AND COALESCE(current_period_end, expires_at) <= now() - interval '7 days';
  GET DIAGNOSTICS v_ended_grace = ROW_COUNT;

  RETURN jsonb_build_object('ended', v_ended_now + v_ended_grace);
END;
$$;
ALTER FUNCTION public.settle_premium_periods(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.settle_premium_periods(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_premium_periods(uuid) TO service_role;

-- 4. Refuse while any other function still names a dropped object.
DO $$
DECLARE
  v_functions text;
BEGIN
  SELECT string_agg(p.oid::regprocedure::text, ', ')
    INTO v_functions
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
     AND (p.prosrc ~* '\m(pi_payments|pi_payment_id|activate_pi_grant|sync_profile_from_grant|backfill_premium_subscriptions)\M'
          OR (p.prosrc ~* '\mcollab_escrow_state\M' AND p.prosrc ~* '\mtoken\M'));
  IF v_functions IS NOT NULL THEN
    RAISE EXCEPTION '0015: functions still use a dropped object: %', v_functions;
  END IF;
END;
$$;

-- 5. The table and columns.
DROP TABLE IF EXISTS public.pi_payments;

DROP INDEX IF EXISTS public.premium_grants_pi_payment_uniq;
ALTER TABLE public.premium_grants DROP COLUMN IF EXISTS pi_payment_id;

ALTER TABLE public.collab_escrow_state DROP COLUMN IF EXISTS token;

-- 6. Allowed values and column comments.
ALTER TABLE public.premium_grants
  DROP CONSTRAINT IF EXISTS premium_grants_grant_type_check,
  ADD CONSTRAINT premium_grants_grant_type_check CHECK (grant_type IN ('promo_beta50', 'paid'));

ALTER TABLE public.premium_subscriptions
  DROP CONSTRAINT IF EXISTS premium_subscriptions_payment_method_check,
  ADD CONSTRAINT premium_subscriptions_payment_method_check CHECK (payment_method IN ('paystack', 'promo'));

COMMENT ON COLUMN public.premium_subscriptions.amount_paid IS 'Last payment in major units (KES or USD).';
COMMENT ON COLUMN public.premium_subscriptions.last_payment_reference IS 'Paystack reference of the last applied payment; a retried activation of the same reference never extends the period twice.';

NOTIFY pgrst, 'reload schema';
