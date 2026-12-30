-- The yearly launch gift for creators, for a database that was built from the baseline.
--
-- The baseline (20261107000000_baseline_from_lovable.sql) is a copy of the live schema of 6 Nov 2026.
-- On 9 Nov 2026 the old database got one more change, which the baseline does not have:
-- drizzle/migrations/0026_creator_yearly_launch_promo.sql. It adds one function,
-- public.redeem_creator_yearly_promo(_code text, _billing text). The billing page calls it when a
-- creator redeems the launch code (src/lib/billing/promo.functions.ts). Without it that call fails.
--
-- This file brings the new database to the same state. It adds the function, its grants and its
-- comment, and nothing else. The table the function writes to (public.promo_redemptions) and the
-- payment method 'promo' are already in the baseline.
--
-- The function below is the drizzle file's text, byte for byte. Change both files or neither.
-- Safe to run again: CREATE OR REPLACE, then the same grants. It writes no rows.
-- Proof on a local PostgreSQL 16: scripts/verify-baseline/run.sh (see its README).
--
-- HOW TO APPLY (the new database; any time after the baseline, before the app is switched over)
--   supabase db push --dry-run      It must name this file and no other. Then: supabase db push
--   Or run the file with psql, or paste it into the SQL editor, and record it afterwards:
--   supabase migration repair --status applied 20261230000000
--   Check: SELECT public.redeem_creator_yearly_promo('x', 'yearly');   -- {"ok": false, "reason": "signin"}

CREATE OR REPLACE FUNCTION public.redeem_creator_yearly_promo(_code text, _billing text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  uid uuid := auth.uid();
  s public.premium_subscriptions%ROWTYPE;
  finish timestamptz;
  stamp timestamptz := now();
BEGIN
  IF uid IS NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'signin'); END IF;
  IF lower(trim(_code)) IS DISTINCT FROM 'betacreator-100' THEN RETURN jsonb_build_object('ok', false, 'reason', 'invalid'); END IF;
  IF _billing IS DISTINCT FROM 'yearly' THEN RETURN jsonb_build_object('ok', false, 'reason', 'yearly_only'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(uid::text || ':premium:live', 0));
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND disabled = false)
     OR EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = uid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unavailable');
  END IF;
  IF EXISTS (SELECT 1 FROM public.brand_identities WHERE user_id = uid)
     OR EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND role = 'brand') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'creator_only');
  END IF;
  IF EXISTS (SELECT 1 FROM public.promo_redemptions WHERE user_id = uid AND code = 'betacreator-100') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'already_used');
  END IF;
  s := public.ensure_premium_row(uid);
  SELECT * INTO s FROM public.premium_subscriptions WHERE user_id = uid AND environment = 'live' FOR UPDATE;
  IF s.auto_renew OR s.paystack_subscription_code IS NOT NULL OR s.pending_plan = 'premium' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'cancel_renewal');
  END IF;
  finish := (CASE WHEN s.plan = 'premium' THEN greatest(stamp, coalesce(s.current_period_end, s.expires_at, stamp)) ELSE stamp END) + interval '1 year';
  INSERT INTO public.promo_redemptions (code, user_id) VALUES ('betacreator-100', uid);
  UPDATE public.premium_subscriptions SET
    plan = 'premium', status = 'active', billing_interval = 'yearly', payment_method = 'promo',
    payment_channel = NULL, amount_paid = 0, currency = coalesce(s.currency, 'KES'),
    started_at = coalesce(s.started_at, stamp), current_period_start = stamp,
    current_period_end = finish, expires_at = finish, auto_renew = false, cancel_at_period_end = false,
    pending_plan = NULL, pending_billing = NULL, pending_effective_at = NULL, pending_requested_at = NULL,
    previous_plan = NULL, previous_plan_ended_at = NULL, payment_failed_at = NULL,
    paystack_plan_code = NULL, paystack_next_payment_date = NULL, updated_at = stamp
  WHERE user_id = uid AND environment = 'live';
  RETURN jsonb_build_object('ok', true, 'expiresAt', finish, 'amountPaid', 0, 'autoRenew', false);
END;
$$;

-- Who may call it: a signed-in user, and the server. Nobody else.
-- On the old database service_role got EXECUTE from the default privileges of the public schema.
-- It is granted by name here, so the result does not depend on those defaults.
REVOKE ALL ON FUNCTION public.redeem_creator_yearly_promo(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_creator_yearly_promo(text, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.redeem_creator_yearly_promo(text, text) IS 'Authenticated creator-only yearly launch gift. Atomic once per account; preserves current entitlement; never starts paid renewal.';

-- Tell the API layer about the new function now.
NOTIFY pgrst, 'reload schema';
