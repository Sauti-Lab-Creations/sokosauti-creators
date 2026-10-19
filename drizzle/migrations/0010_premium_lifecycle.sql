-- Premium lifecycle: the creators port of SokoSauti's subscription lifecycle
-- (SokoSauti drizzle 0004_guard_paid_plan_downgrade + 0006_subscription_lifecycle).
-- Contract: SokoSauti docs/subscription-lifecycle.md; differences in docs/premium-lifecycle.md.
--
-- Safe to re-run, and safe while the previous app build is still live: new objects
-- only, plus these changes to existing ones:
--   - protect_profile_sensitive_fields becomes SECURITY INVOKER (section 6), so a
--     creator can no longer PATCH their own profile to Premium / verified. A user-client
--     write of a protected column by the previous build (its disableAccount) is
--     reverted from here on: apply 0010 right before publishing the new build.
--   - sync_profile_from_grant defers to the lifecycle row, and turns a payment the
--     previous build applies after this migration into one more month on that row.
--   - activate_pi_grant gains an optional _expires_at, accepts Pi's 'Pi Network'
--     mainnet name, stops writing profiles itself (the legacy trigger still does for
--     the old build) and no longer marks pi_payments 'completed' (the caller does).
--   - claim_beta50_slot is revoked from signed-in users (section 12b).
-- activate_paid_grant, cancel_premium and the premium_grants -> profiles trigger keep
-- working; 0011 retires them right after the new app is published.
--
-- Manual verification (as postgres; the whole thing is rolled back):
--   BEGIN;
--   UPDATE public.premium_subscriptions
--      SET auto_renew = false, current_period_end = now() - interval '1 minute',
--          expires_at = now() - interval '1 minute'
--    WHERE user_id = '<uuid>' AND environment = 'live' AND plan = 'premium';
--   SELECT public.settle_premium_periods('<uuid>');            -- expect {"ended": 1}
--   SELECT is_premium, premium_expires_at FROM public.profiles WHERE id = '<uuid>';
--                                                               -- expect false, NULL
--   ROLLBACK;

-- 1. One lifecycle row per creator (public.subscriptions holds fan follows here).
CREATE TABLE IF NOT EXISTS public.premium_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  environment text NOT NULL DEFAULT 'live',
  plan text NOT NULL DEFAULT 'free',
  status text NOT NULL DEFAULT 'active',
  billing_interval text,
  payment_method text,
  payment_channel text,
  currency text,
  amount_paid numeric,
  started_at timestamptz,
  current_period_start timestamptz,
  current_period_end timestamptz,
  expires_at timestamptz,
  auto_renew boolean NOT NULL DEFAULT false,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  pending_plan text,
  pending_billing text,
  pending_effective_at timestamptz,
  pending_requested_at timestamptz,
  previous_plan text,
  previous_plan_ended_at timestamptz,
  payment_failed_at timestamptz,
  paystack_customer_code text,
  paystack_subscription_code text,
  paystack_email_token text,
  paystack_plan_code text,
  paystack_card_brand text,
  paystack_card_last4 text,
  paystack_next_payment_date timestamptz,
  last_payment_reference text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT premium_subscriptions_user_id_environment_key UNIQUE (user_id, environment),
  CONSTRAINT premium_subscriptions_plan_check CHECK (plan IN ('free', 'premium')),
  CONSTRAINT premium_subscriptions_status_check CHECK (status IN ('active', 'past_due', 'canceled')),
  CONSTRAINT premium_subscriptions_billing_interval_check CHECK (billing_interval IN ('monthly', 'yearly')),
  CONSTRAINT premium_subscriptions_payment_method_check CHECK (payment_method IN ('paystack', 'pi_network', 'promo')),
  CONSTRAINT premium_subscriptions_pending_plan_check CHECK (pending_plan IN ('free', 'premium')),
  CONSTRAINT premium_subscriptions_pending_billing_check CHECK (pending_billing IN ('monthly', 'yearly'))
);
CREATE INDEX IF NOT EXISTS premium_subscriptions_customer_code_idx
  ON public.premium_subscriptions (paystack_customer_code) WHERE paystack_customer_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS premium_subscriptions_subscription_code_idx
  ON public.premium_subscriptions (paystack_subscription_code) WHERE paystack_subscription_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS premium_subscriptions_period_end_idx
  ON public.premium_subscriptions (current_period_end) WHERE plan = 'premium';

COMMENT ON TABLE public.premium_subscriptions IS 'Creator Premium lifecycle, one row per (user_id, environment). The ''live'' row is mirrored into profiles.is_premium / verified / premium_expires_at by sync_profile_from_premium.';
COMMENT ON COLUMN public.premium_subscriptions.auto_renew IS 'Single source of truth for "Paystack will charge at period end"; cancel_at_period_end is informational.';
COMMENT ON COLUMN public.premium_subscriptions.expires_at IS 'Always equal to current_period_end (kept for parity with SokoSauti).';
COMMENT ON COLUMN public.premium_subscriptions.amount_paid IS 'Last payment in major units (KES, USD or PI).';
COMMENT ON COLUMN public.premium_subscriptions.last_payment_reference IS 'Paystack reference or ''PI-{paymentId}'' of the last applied payment; a retried activation of the same reference never extends the period twice.';
COMMENT ON COLUMN public.premium_subscriptions.payment_failed_at IS 'Last failed renewal charge (invoice.payment_failed). Survives a settle to Free; cleared by a successful activation.';

-- Owner may read their row; every write goes through the service role.
ALTER TABLE public.premium_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.premium_subscriptions TO authenticated;
GRANT ALL ON public.premium_subscriptions TO service_role;
DROP POLICY IF EXISTS "Users read own premium subscription" ON public.premium_subscriptions;
CREATE POLICY "Users read own premium subscription"
  ON public.premium_subscriptions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- 2. Card authorizations live off the lifecycle table: its owner SELECT policy
--    exposes every column to the signed-in user.
CREATE TABLE IF NOT EXISTS public.premium_subscription_secrets (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  environment text NOT NULL DEFAULT 'live',
  paystack_authorization_code text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, environment)
);
ALTER TABLE public.premium_subscription_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.premium_subscription_secrets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.premium_subscription_secrets TO service_role;

-- 3. Cache of the creators Paystack plans ("SokoSauti Creators Premium · …").
--    amount_minor is part of the key so a price change creates a new Paystack plan
--    instead of selling the frozen old amount.
CREATE TABLE IF NOT EXISTS public.paystack_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan text NOT NULL,
  billing text NOT NULL,
  currency text NOT NULL,
  mode text NOT NULL,
  plan_code text NOT NULL UNIQUE,
  amount_minor bigint NOT NULL,
  "interval" text NOT NULL,
  name text NOT NULL,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT paystack_plans_plan_check CHECK (plan = 'premium'),
  CONSTRAINT paystack_plans_plan_billing_currency_mode_amount_key
    UNIQUE (plan, billing, currency, mode, amount_minor)
);
ALTER TABLE public.paystack_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paystack_plans FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.paystack_plans TO service_role;

-- 4. Exactly-once claims: the paid reference (Pi: 'PI-{paymentId}') is the key.
CREATE TABLE IF NOT EXISTS public.payment_fulfillments (
  reference text PRIMARY KEY,
  provider text NOT NULL DEFAULT 'paystack',
  user_id uuid,
  purpose text NOT NULL,
  source text NOT NULL,
  event text,
  amount_minor bigint,
  currency text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payment_fulfillments_user_idx
  ON public.payment_fulfillments (user_id, created_at DESC);
ALTER TABLE public.payment_fulfillments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_fulfillments FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.payment_fulfillments TO service_role;

-- 5. Audit log of every Paystack event the creators app receives.
CREATE TABLE IF NOT EXISTS public.paystack_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event text NOT NULL,
  reference text,
  subscription_code text,
  customer_code text,
  source text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT paystack_events_source_check CHECK (source IN ('relay', 'direct'))
);
CREATE INDEX IF NOT EXISTS paystack_events_reference_idx ON public.paystack_events (reference);
CREATE INDEX IF NOT EXISTS paystack_events_subscription_code_idx ON public.paystack_events (subscription_code);
ALTER TABLE public.paystack_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.paystack_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.paystack_events TO service_role;

-- 6. Entitlement mirror. The live row decides profiles.is_premium / verified /
--    premium_expires_at, which the blue tick, Collabs, booking link, invite emails and
--    video normalisation read.
--    protect_profile_sensitive_fields (BEFORE UPDATE on profiles) puts back verified,
--    is_premium, tier, verification_status, verified_at, verification_requested_at,
--    premium_expires_at and disabled unless the writer is the service role, postgres or
--    supabase_admin. It was SECURITY DEFINER, so current_user inside it was always its
--    owner (postgres) and it reverted nothing: any creator could PATCH their own profile
--    to Premium or verified. As SECURITY INVOKER it sees the real role: a signed-in
--    creator's own UPDATE of those columns is silently reverted (their other columns
--    still save). The service role still writes them, and so does every function below
--    that writes them, because each is SECURITY DEFINER and OWNER TO postgres (inside
--    it current_user is postgres). App code that writes a protected column must use the
--    service-role client.
ALTER FUNCTION public.protect_profile_sensitive_fields() SECURITY INVOKER;

-- Returns whether the profile changed.
CREATE OR REPLACE FUNCTION public.apply_premium_to_profile(_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_plan text;
  v_end timestamptz;
  v_changed integer := 0;
BEGIN
  SELECT plan, current_period_end INTO v_plan, v_end
    FROM public.premium_subscriptions
   WHERE user_id = _user_id AND environment = 'live';
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_plan = 'premium' THEN
    UPDATE public.profiles
       SET is_premium = true,
           verified = true,
           verification_status = 'approved',
           verified_at = COALESCE(verified_at, now()),
           premium_expires_at = v_end
     WHERE id = _user_id
       AND (is_premium IS DISTINCT FROM true
            OR verified IS DISTINCT FROM true
            OR verification_status IS DISTINCT FROM 'approved'
            OR verified_at IS NULL
            OR premium_expires_at IS DISTINCT FROM v_end);
  ELSE
    -- verified is left as it is, as before.
    UPDATE public.profiles
       SET is_premium = false,
           premium_expires_at = NULL
     WHERE id = _user_id
       AND (is_premium IS DISTINCT FROM false OR premium_expires_at IS NOT NULL);
  END IF;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  RETURN v_changed > 0;
END;
$$;
ALTER FUNCTION public.apply_premium_to_profile(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.apply_premium_to_profile(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.sync_profile_from_premium()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
BEGIN
  IF NEW.environment = 'live' THEN
    PERFORM public.apply_premium_to_profile(NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.sync_profile_from_premium() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_profile_from_premium() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS sync_profile_from_premium ON public.premium_subscriptions;
CREATE TRIGGER sync_profile_from_premium
  AFTER INSERT OR UPDATE ON public.premium_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_from_premium();

-- 7. Premium never falls to Free while the period it paid for is still running.
CREATE OR REPLACE FUNCTION public.guard_premium_downgrade()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.plan IS DISTINCT FROM 'free' AND NEW.plan = 'free'
     AND OLD.status = 'active'
     AND COALESCE(OLD.current_period_end, OLD.expires_at) > now() THEN
    RAISE EXCEPTION 'Cannot move Premium to Free before its paid period ends (%).', COALESCE(OLD.current_period_end, OLD.expires_at);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_premium_downgrade() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS guard_premium_downgrade ON public.premium_subscriptions;
CREATE TRIGGER guard_premium_downgrade
  BEFORE UPDATE OF plan ON public.premium_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.guard_premium_downgrade();

-- 8. Period settlement. Two single-statement UPDATEs whose WHERE re-checks the whole
--    condition: under READ COMMITTED a row another caller (cron, page load,
--    subscription.disable webhook) already moved fails the re-evaluated
--    plan = 'premium' and is skipped, so nothing double-applies. guard_premium_downgrade
--    allows the move because period_end <= now() (or OLD.status <> 'active'); the
--    profile follows through sync_profile_from_premium.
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
  -- Ends now: one-off payers (mobile money, bank, Pi, promo), scheduled moves to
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

CREATE OR REPLACE FUNCTION public.settle_my_premium()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'unauthenticated');
  END IF;
  RETURN public.settle_premium_periods(v_user_id);
END;
$$;

-- A SECURITY DEFINER function runs under its owner's RLS, and a drizzle migration
-- creates functions as the migration role. Setting the owner explicitly fails loudly
-- when that role cannot, and row_security = off turns a wrong owner into an error at
-- call time instead of a silent zero-row update.
ALTER FUNCTION public.settle_premium_periods(uuid) OWNER TO postgres;
ALTER FUNCTION public.settle_my_premium() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.settle_premium_periods(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_premium_periods(uuid) TO service_role;
-- pg_cron runs the job as the role that scheduled it (this migration's role);
-- a no-op when that role is postgres, the owner.
GRANT EXECUTE ON FUNCTION public.settle_premium_periods(uuid) TO CURRENT_USER;
REVOKE ALL ON FUNCTION public.settle_my_premium() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.settle_my_premium() TO authenticated, service_role;

-- 9. Launch backfill (owner decision 2, 19 Oct 2026): every creator who has or had
--    Premium keeps it for one year from the date they first activated it, and nobody
--    is moved to Free at launch.
--      holders     = creators with a legacy premium_grants row, plus, in the launch call
--                    only (_include_flag_holders => true, section 13), creators whose
--                    profiles.is_premium is set (one production creator has the flag
--                    and no grant);
--      activation  = MIN(granted_at) of their grants, else profiles.created_at;
--      period end  = GREATEST(activation + 1 year, MAX(expires_at) of their is_active
--                    grants, cancelled or not);
--      row         = premium, active, yearly, auto_renew false (no Paystack
--                    subscription: they renew by paying at the end), payment_method
--                    of the latest grant (promo_beta50 -> promo, paid -> paystack,
--                    pi -> pi_network, none -> promo); currency, amount_paid and
--                    last_payment_reference of that grant when it was a payment
--                    (NULL for promo, so the billing page still defaults to KES).
--    "Legacy" grants are the ones the new fulfilment code did not write: a grant whose
--    reference was claimed in payment_fulfillments by the app or by the legacy trigger
--    (source <> 'backfill', e.g. 'legacy_window', section 11) is a ledger row of a
--    payment already applied to the lifecycle row and is ignored here.
--    The is_premium flag is trusted once, at launch, and never again: every later call
--    (ensure_premium_row, 0011) leaves _include_flag_holders false, so a flag that is
--    not backed by a grant can never turn into a free year.
--    Idempotent. It never rewrites a row that already exists, except:
--      - a Free row nobody has used yet (created by ensure_premium_row before the
--        backfill reached that creator) gets the launch terms;
--      - a one-off Premium row is extended, never shortened, to a later legacy grant.
--    Every Paystack / Pi reference already applied as a grant is recorded in
--    payment_fulfillments (source 'backfill'), so a late redelivery of a legacy charge
--    or an old tab's verify call is a duplicate for the new code, not a second month.
DROP FUNCTION IF EXISTS public.backfill_premium_subscriptions(uuid);
CREATE OR REPLACE FUNCTION public.backfill_premium_subscriptions(
  _user_id uuid DEFAULT NULL,
  _include_flag_holders boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
DECLARE
  r record;
  s public.premium_subscriptions%ROWTYPE;
  v_end timestamptz;
  v_method text;
  v_currency text;
  v_amount numeric;
  v_channel text;
  v_reference text;
  v_n integer;
  v_ledger integer := 0;
  v_created integer := 0;
  v_upgraded integer := 0;
  v_extended integer := 0;
  v_synced integer := 0;
BEGIN
  INSERT INTO public.payment_fulfillments
         (reference, provider, user_id, purpose, source, event, amount_minor, currency, details, created_at)
  SELECT COALESCE(g.paystack_reference, 'PI-' || g.pi_payment_id),
         CASE WHEN g.paystack_reference IS NOT NULL THEN 'paystack' ELSE 'pi' END,
         g.creator_id,
         'legacy_premium_grant',
         'backfill',
         NULL,
         g.amount_cents,
         g.currency,
         jsonb_build_object('grant_id', g.id, 'grant_type', g.grant_type,
                            'granted_at', g.granted_at, 'expires_at', g.expires_at),
         g.granted_at
    FROM public.premium_grants g
   WHERE (g.paystack_reference IS NOT NULL OR g.pi_payment_id IS NOT NULL)
     AND (_user_id IS NULL OR g.creator_id = _user_id)
  ON CONFLICT (reference) DO NOTHING;
  GET DIAGNOSTICS v_ledger = ROW_COUNT;

  FOR r IN
    WITH legacy AS (
      SELECT g.*
        FROM public.premium_grants g
       WHERE (_user_id IS NULL OR g.creator_id = _user_id)
         AND NOT EXISTS (
               SELECT 1 FROM public.payment_fulfillments f
                WHERE f.reference = COALESCE(g.paystack_reference, 'PI-' || g.pi_payment_id)
                  AND f.source <> 'backfill')
    ),
    holders AS (
      SELECT creator_id AS user_id FROM legacy
      UNION
      SELECT p.id FROM public.profiles p
       WHERE _include_flag_holders
         AND p.is_premium AND (_user_id IS NULL OR p.id = _user_id)
    )
    SELECT h.user_id,
           COALESCE(agg.first_granted_at, p.created_at) AS activation,
           agg.max_active_expiry,
           lg.grant_type AS latest_type,
           lg.currency AS latest_currency,
           lg.amount_cents AS latest_amount,
           COALESCE(lg.paystack_reference, 'PI-' || lg.pi_payment_id) AS latest_reference
      FROM holders h
      JOIN auth.users u ON u.id = h.user_id
      LEFT JOIN public.profiles p ON p.id = h.user_id
      LEFT JOIN LATERAL (
        SELECT min(l.granted_at) AS first_granted_at,
               max(l.expires_at) FILTER (WHERE l.is_active) AS max_active_expiry
          FROM legacy l WHERE l.creator_id = h.user_id
      ) agg ON true
      LEFT JOIN LATERAL (
        SELECT l.grant_type, l.currency, l.amount_cents, l.paystack_reference, l.pi_payment_id
          FROM legacy l WHERE l.creator_id = h.user_id
         ORDER BY l.granted_at DESC, l.created_at DESC, l.id DESC
         LIMIT 1
      ) lg ON true
     ORDER BY h.user_id
  LOOP
    v_end := GREATEST(r.activation + interval '1 year', r.max_active_expiry);
    v_method := CASE r.latest_type WHEN 'paid' THEN 'paystack' WHEN 'pi' THEN 'pi_network' ELSE 'promo' END;
    v_channel := CASE r.latest_type WHEN 'pi' THEN 'pi' END;
    v_currency := CASE r.latest_type WHEN 'paid' THEN upper(r.latest_currency) WHEN 'pi' THEN 'PI' END;
    v_amount := CASE r.latest_type
                  WHEN 'paid' THEN trim_scale(round(r.latest_amount::numeric / 100, 2))
                  WHEN 'pi' THEN trim_scale(round(r.latest_amount::numeric / 10000000, 7))
                END;
    v_reference := CASE WHEN r.latest_type IN ('paid', 'pi') THEN r.latest_reference END;

    SELECT * INTO s FROM public.premium_subscriptions
     WHERE user_id = r.user_id AND environment = 'live'
     FOR UPDATE;

    IF NOT FOUND THEN
      INSERT INTO public.premium_subscriptions (
        user_id, environment, plan, status, billing_interval, payment_method, payment_channel,
        currency, amount_paid, started_at, current_period_start, current_period_end, expires_at,
        auto_renew, cancel_at_period_end, last_payment_reference
      ) VALUES (
        r.user_id, 'live', 'premium', 'active', 'yearly', v_method, v_channel,
        v_currency, v_amount, r.activation, r.activation, v_end, v_end,
        false, false, v_reference
      )
      ON CONFLICT (user_id, environment) DO NOTHING;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_created := v_created + v_n;
    ELSIF s.plan = 'free'
          AND s.previous_plan IS NULL
          AND s.started_at IS NULL
          AND s.current_period_end IS NULL
          AND s.payment_method IS NULL
          AND s.last_payment_reference IS NULL
          AND s.paystack_subscription_code IS NULL THEN
      UPDATE public.premium_subscriptions
         SET plan = 'premium',
             status = 'active',
             billing_interval = 'yearly',
             payment_method = v_method,
             payment_channel = v_channel,
             currency = v_currency,
             amount_paid = v_amount,
             started_at = r.activation,
             current_period_start = r.activation,
             current_period_end = v_end,
             expires_at = v_end,
             auto_renew = false,
             cancel_at_period_end = false,
             last_payment_reference = v_reference,
             updated_at = now()
       WHERE id = s.id;
      v_upgraded := v_upgraded + 1;
    ELSIF s.plan = 'premium'
          AND NOT s.auto_renew
          AND r.max_active_expiry > COALESCE(s.current_period_end, '-infinity'::timestamptz) THEN
      UPDATE public.premium_subscriptions
         SET current_period_end = r.max_active_expiry,
             expires_at = r.max_active_expiry,
             updated_at = now()
       WHERE id = s.id;
      v_extended := v_extended + 1;
    END IF;

    -- Repairs a profile the legacy code wrote directly (activate_paid_grant).
    IF public.apply_premium_to_profile(r.user_id) THEN
      v_synced := v_synced + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ledger', v_ledger, 'created', v_created, 'upgraded', v_upgraded,
    'extended', v_extended, 'profiles_synced', v_synced
  );
END;
$$;
ALTER FUNCTION public.backfill_premium_subscriptions(uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.backfill_premium_subscriptions(uuid, boolean) FROM PUBLIC, anon, authenticated, service_role;

-- 10. The live row, created on demand under an advisory lock (never INSERT it from
--     app code). Until 0011, a creator who still holds Premium from before this
--     migration (a grant written by the old app after the backfill ran) gets the
--     launch terms instead of a Free row that would switch their Premium off. Legacy
--     grants only: profiles.is_premium alone never earns the launch terms here.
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

  PERFORM public.backfill_premium_subscriptions(_user_id => _user_id, _include_flag_holders => false);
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

-- 11. The legacy grant -> profile trigger stays (the old app needs it until 0011) but
--     no longer overrides a lifecycle row, and ignores ledger rows the new fulfilment
--     code writes (their reference is claimed in payment_fulfillments).
--     A payment the previous build applies after this migration (activate_paid_grant,
--     or activate_pi_grant's old four-argument call) for a creator who already has a
--     lifecycle row (a launch gift, say) is one more month on that row: from
--     GREATEST(now(), current_period_end), as the new app renews. Its reference is
--     claimed in payment_fulfillments with source 'legacy_window' first, so it counts
--     exactly once: the backfill (0011) skips claimed grants, and the new app treats a
--     redelivery or verify of that reference as a duplicate. A grant whose reference is
--     already claimed (the new app's own ledger rows) never extends anything here.
CREATE OR REPLACE FUNCTION public.sync_profile_from_grant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET row_security = off
AS $function$
DECLARE
  _active RECORD;
  _uid UUID := COALESCE(NEW.creator_id, OLD.creator_id);
  _ref TEXT := CASE WHEN TG_OP = 'DELETE'
                    THEN COALESCE(OLD.paystack_reference, 'PI-' || OLD.pi_payment_id)
                    ELSE COALESCE(NEW.paystack_reference, 'PI-' || NEW.pi_payment_id) END;
  _claimed integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.premium_subscriptions WHERE user_id = _uid AND environment = 'live') THEN
    IF TG_OP = 'INSERT' AND NEW.grant_type IN ('paid', 'pi') AND _ref IS NOT NULL THEN
      INSERT INTO public.payment_fulfillments
             (reference, provider, user_id, purpose, source, event, amount_minor, currency, details)
      VALUES (_ref,
              CASE WHEN NEW.paystack_reference IS NOT NULL THEN 'paystack' ELSE 'pi' END,
              _uid,
              'legacy_premium_grant',
              'legacy_window',
              NULL,
              NEW.amount_cents,
              NEW.currency,
              jsonb_build_object('grant_id', NEW.id, 'grant_type', NEW.grant_type,
                                 'granted_at', NEW.granted_at, 'expires_at', NEW.expires_at))
      ON CONFLICT (reference) DO NOTHING;
      GET DIAGNOSTICS _claimed = ROW_COUNT;

      IF _claimed > 0 THEN
        -- One statement, so a concurrent payment for the same creator extends the
        -- period it left (the row lock re-reads current_period_end). The same fields
        -- activatePremium writes for a one-off monthly payment; auto_renew and the
        -- Paystack subscription fields are left as they are.
        UPDATE public.premium_subscriptions
           SET plan = 'premium',
               status = 'active',
               billing_interval = 'monthly',
               payment_method = CASE NEW.grant_type WHEN 'pi' THEN 'pi_network' ELSE 'paystack' END,
               payment_channel = CASE NEW.grant_type WHEN 'pi' THEN 'pi' END,
               currency = CASE NEW.grant_type WHEN 'pi' THEN 'PI' ELSE upper(NEW.currency) END,
               amount_paid = CASE NEW.grant_type
                               WHEN 'pi' THEN trim_scale(round(NEW.amount_cents::numeric / 10000000, 7))
                               ELSE trim_scale(round(NEW.amount_cents::numeric / 100, 2))
                             END,
               started_at = now(),
               current_period_start = GREATEST(now(), current_period_end),
               current_period_end = GREATEST(now(), current_period_end) + interval '1 month',
               expires_at = GREATEST(now(), current_period_end) + interval '1 month',
               cancel_at_period_end = false,
               pending_plan = NULL,
               pending_billing = NULL,
               pending_effective_at = NULL,
               pending_requested_at = NULL,
               previous_plan = NULL,
               previous_plan_ended_at = NULL,
               payment_failed_at = NULL,
               last_payment_reference = _ref,
               updated_at = now()
         WHERE user_id = _uid AND environment = 'live';
      END IF;
    END IF;
    PERFORM public.apply_premium_to_profile(_uid);
    RETURN NULL;
  END IF;
  IF _ref IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.payment_fulfillments WHERE reference = _ref AND source <> 'backfill') THEN
    RETURN NULL;
  END IF;

  -- A cancelled grant still confers premium until it expires — cancel only
  -- disables auto-renewal. Only exclude fully expired or inactive grants.
  SELECT expires_at INTO _active FROM public.premium_grants
    WHERE creator_id = _uid AND is_active = true
      AND expires_at > now()
    ORDER BY granted_at DESC LIMIT 1;
  IF FOUND THEN
    UPDATE public.profiles SET
      is_premium = true,
      verified = true,
      verification_status = 'approved',
      verified_at = COALESCE(verified_at, now()),
      premium_expires_at = _active.expires_at
    WHERE id = _uid;
  ELSE
    UPDATE public.profiles SET
      is_premium = false,
      premium_expires_at = NULL
    WHERE id = _uid;
  END IF;
  RETURN NULL;
END;
$function$;
ALTER FUNCTION public.sync_profile_from_grant() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.sync_profile_from_grant() FROM PUBLIC, anon, authenticated;

-- 12. activate_pi_grant becomes the Pi ledger + mainnet guard only: the caller
--     activates Premium on premium_subscriptions. The old four-argument call still
--     works (_expires_at defaults to now() + 1 month, as before), and until 0011 the
--     legacy trigger above still turns that grant into Premium for the old app.
--     The Pi Platform API names its networks 'Pi Network' (mainnet) and 'Pi Testnet';
--     the app stores 'mainnet' / 'testnet'. Both mainnet spellings are accepted;
--     anything else (testnet, 'Pi Testnet', unknown) still raises. It no longer marks
--     pi_payments 'completed' (the caller does, after Pi completes the payment; the
--     previous build already did so itself before calling this).
DROP FUNCTION IF EXISTS public.activate_pi_grant(uuid, text, numeric, text);
CREATE OR REPLACE FUNCTION public.activate_pi_grant(
  _user_id uuid,
  _pi_payment_id text,
  _amount numeric,
  _txid text,
  _expires_at timestamptz DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _grant_id uuid;
  _network text;
BEGIN
  SELECT lower(network) INTO _network
  FROM public.pi_payments
  WHERE pi_payment_id = _pi_payment_id
    AND user_id = _user_id;

  IF _network IS NULL THEN
    RAISE EXCEPTION 'Pi payment record not found';
  END IF;

  IF _network NOT IN ('mainnet', 'pi network') THEN
    RAISE EXCEPTION 'Testnet payments cannot activate Premium';
  END IF;

  SELECT id INTO _grant_id FROM public.premium_grants WHERE pi_payment_id = _pi_payment_id;
  IF _grant_id IS NOT NULL THEN
    RETURN _grant_id;
  END IF;

  INSERT INTO public.premium_grants (
    creator_id, grant_type, pi_payment_id, amount_cents, currency, expires_at, is_active
  ) VALUES (
    _user_id, 'pi', _pi_payment_id, (ROUND(_amount * 10000000))::integer, 'PI',
    COALESCE(_expires_at, now() + interval '1 month'), true
  )
  ON CONFLICT (pi_payment_id) WHERE pi_payment_id IS NOT NULL DO NOTHING
  RETURNING id INTO _grant_id;
  IF _grant_id IS NULL THEN
    SELECT id INTO _grant_id FROM public.premium_grants WHERE pi_payment_id = _pi_payment_id;
  END IF;

  -- Records the verified txid only. The status stays as it is: the app grants
  -- Premium BEFORE completing the payment at Pi (so Pi's incomplete-payment callback
  -- can retry) and marks the row 'completed' itself once Pi has completed it.
  UPDATE public.pi_payments
    SET txid = COALESCE(_txid, txid),
        updated_at = now()
    WHERE pi_payment_id = _pi_payment_id
      AND _txid IS NOT NULL
      AND txid IS DISTINCT FROM _txid;

  RETURN _grant_id;
END;
$function$;
ALTER FUNCTION public.activate_pi_grant(uuid, text, numeric, text, timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.activate_pi_grant(uuid, text, numeric, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_pi_grant(uuid, text, numeric, text, timestamptz) TO service_role;

-- 12b. claim_beta50_slot hands any signed-in creator a promo_beta50 grant, which
--      ensure_premium_row would turn into a launch year until 0011. Nothing calls it
--      (the new app does not; the previous build only reads beta50_slots_remaining),
--      so signed-in users lose it here already; 0011 also takes it from service_role.
DO $$
BEGIN
  IF to_regprocedure('public.claim_beta50_slot(uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.claim_beta50_slot(uuid) FROM PUBLIC, anon, authenticated;
  END IF;
END;
$$;

-- 13. Launch backfill: the only call that counts profiles.is_premium (owner decision 2).
SELECT public.backfill_premium_subscriptions(_user_id => NULL, _include_flag_holders => true);

-- 14. Every 15 minutes, in SQL (no HTTP call, so no cron secret is involved).
DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.unschedule('settle-premium-periods')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'settle-premium-periods');
    PERFORM cron.schedule(
      'settle-premium-periods',
      '*/15 * * * *',
      $cron$SELECT public.settle_premium_periods();$cron$
    );
  END IF;
END;
$$;
