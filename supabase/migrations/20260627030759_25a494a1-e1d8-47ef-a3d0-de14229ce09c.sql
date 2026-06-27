
-- ============================================================
-- premium_grants
-- ============================================================
CREATE TABLE IF NOT EXISTS public.premium_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  grant_type TEXT NOT NULL CHECK (grant_type IN ('promo_beta50','paid')),
  paystack_reference TEXT,
  amount_cents INTEGER,
  currency TEXT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS premium_grants_creator_active_idx
  ON public.premium_grants (creator_id) WHERE is_active = true;
CREATE UNIQUE INDEX IF NOT EXISTS premium_grants_paystack_ref_uniq
  ON public.premium_grants (paystack_reference) WHERE paystack_reference IS NOT NULL;

GRANT SELECT ON public.premium_grants TO authenticated;
GRANT ALL ON public.premium_grants TO service_role;

ALTER TABLE public.premium_grants ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own grants"
  ON public.premium_grants FOR SELECT
  TO authenticated
  USING (auth.uid() = creator_id);

-- ============================================================
-- promo_redemptions
-- ============================================================
CREATE TABLE IF NOT EXISTS public.promo_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (code, user_id)
);

GRANT SELECT ON public.promo_redemptions TO authenticated;
GRANT ALL ON public.promo_redemptions TO service_role;

ALTER TABLE public.promo_redemptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own redemptions"
  ON public.promo_redemptions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- ============================================================
-- marketplace_sync_log
-- ============================================================
CREATE TABLE IF NOT EXISTS public.marketplace_sync_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id UUID,
  event TEXT NOT NULL,
  status_code INTEGER,
  response_body TEXT,
  attempt INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT ALL ON public.marketplace_sync_log TO service_role;
ALTER TABLE public.marketplace_sync_log ENABLE ROW LEVEL SECURITY;
-- no policies = locked to service_role

-- ============================================================
-- profiles columns
-- ============================================================
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS instagram_handle TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_handle TEXT,
  ADD COLUMN IF NOT EXISTS x_handle TEXT,
  ADD COLUMN IF NOT EXISTS instagram_followers INTEGER,
  ADD COLUMN IF NOT EXISTS tiktok_followers INTEGER,
  ADD COLUMN IF NOT EXISTS x_followers INTEGER,
  ADD COLUMN IF NOT EXISTS premium_expires_at TIMESTAMPTZ;

-- ============================================================
-- Trigger update: allow backend to flip premium_expires_at
-- (existing trigger blocks verified, is_premium, etc — we replace it)
-- ============================================================
CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    RETURN NEW;
  END IF;
  NEW.verified := OLD.verified;
  NEW.is_premium := OLD.is_premium;
  NEW.tier := OLD.tier;
  NEW.verification_status := OLD.verification_status;
  NEW.verified_at := OLD.verified_at;
  NEW.verification_requested_at := OLD.verification_requested_at;
  NEW.premium_expires_at := OLD.premium_expires_at;
  RETURN NEW;
END;
$$;

-- ============================================================
-- claim_beta50_slot — atomically grants free premium if slot available
-- ============================================================
CREATE OR REPLACE FUNCTION public.claim_beta50_slot(_user_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _existing UUID;
  _count INTEGER;
  _expires TIMESTAMPTZ;
BEGIN
  IF auth.uid() <> _user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  -- Atomic: serialize all callers
  PERFORM pg_advisory_xact_lock(hashtext('beta50_slot'));

  -- Already redeemed?
  SELECT id INTO _existing FROM public.promo_redemptions
    WHERE code = 'betacreator-50' AND user_id = _user_id;
  IF _existing IS NOT NULL THEN
    RETURN 'already_claimed';
  END IF;

  -- Already premium (paid)?
  IF EXISTS (
    SELECT 1 FROM public.premium_grants
    WHERE creator_id = _user_id AND is_active = true AND expires_at > now()
  ) THEN
    RETURN 'already_premium';
  END IF;

  SELECT COUNT(*) INTO _count FROM public.promo_redemptions
    WHERE code = 'betacreator-50';
  IF _count >= 50 THEN
    RETURN 'exhausted';
  END IF;

  _expires := now() + INTERVAL '1 month';

  INSERT INTO public.promo_redemptions (code, user_id)
    VALUES ('betacreator-50', _user_id);

  INSERT INTO public.premium_grants (
    creator_id, grant_type, amount_cents, currency, expires_at, is_active
  ) VALUES (
    _user_id, 'promo_beta50', 0, 'USD', _expires, true
  );

  UPDATE public.profiles
    SET is_premium = true,
        verified = true,
        verified_at = COALESCE(verified_at, now()),
        verification_status = 'approved',
        premium_expires_at = _expires
    WHERE id = _user_id;

  RETURN 'granted';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_beta50_slot(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_beta50_slot(UUID) TO authenticated;

-- ============================================================
-- activate_paid_grant — service-role only
-- ============================================================
CREATE OR REPLACE FUNCTION public.activate_paid_grant(
  _user_id UUID,
  _ref TEXT,
  _cents INTEGER,
  _currency TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _grant_id UUID;
  _expires TIMESTAMPTZ;
  _existing UUID;
BEGIN
  -- Idempotent on Paystack reference
  SELECT id INTO _existing FROM public.premium_grants
    WHERE paystack_reference = _ref;
  IF _existing IS NOT NULL THEN
    RETURN _existing;
  END IF;

  _expires := now() + INTERVAL '1 month';

  INSERT INTO public.premium_grants (
    creator_id, grant_type, paystack_reference, amount_cents, currency, expires_at, is_active
  ) VALUES (
    _user_id, 'paid', _ref, _cents, _currency, _expires, true
  )
  RETURNING id INTO _grant_id;

  UPDATE public.profiles
    SET is_premium = true,
        verified = true,
        verified_at = COALESCE(verified_at, now()),
        verification_status = 'approved',
        premium_expires_at = _expires
    WHERE id = _user_id;

  RETURN _grant_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.activate_paid_grant(UUID, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_paid_grant(UUID, TEXT, INTEGER, TEXT) TO service_role;

-- ============================================================
-- cancel_premium — caller cancels their own current grant
-- (kept active until expires_at, then expires naturally)
-- ============================================================
CREATE OR REPLACE FUNCTION public.cancel_premium(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() <> _user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  UPDATE public.premium_grants
    SET cancelled_at = now()
    WHERE creator_id = _user_id AND is_active = true AND cancelled_at IS NULL;
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cancel_premium(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_premium(UUID) TO authenticated;

-- ============================================================
-- beta50_slots_remaining — public helper
-- ============================================================
CREATE OR REPLACE FUNCTION public.beta50_slots_remaining()
RETURNS INTEGER
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT GREATEST(0, 50 - COUNT(*))::INTEGER
  FROM public.promo_redemptions WHERE code = 'betacreator-50';
$$;

REVOKE EXECUTE ON FUNCTION public.beta50_slots_remaining() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.beta50_slots_remaining() TO authenticated;
