-- 1. Allow 'pi' grant_type
ALTER TABLE public.premium_grants DROP CONSTRAINT IF EXISTS premium_grants_grant_type_check;
ALTER TABLE public.premium_grants ADD CONSTRAINT premium_grants_grant_type_check
  CHECK (grant_type = ANY (ARRAY['promo_beta50'::text, 'paid'::text, 'pi'::text]));

-- 2. Add Pi payment reference (unique when set) for idempotent activation
ALTER TABLE public.premium_grants ADD COLUMN IF NOT EXISTS pi_payment_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS premium_grants_pi_payment_uniq
  ON public.premium_grants(pi_payment_id) WHERE pi_payment_id IS NOT NULL;

-- 3. pi_payments tracking table
CREATE TABLE IF NOT EXISTS public.pi_payments (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  pi_payment_id TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount NUMERIC(20, 7) NOT NULL,
  memo TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  network TEXT NOT NULL DEFAULT 'testnet',
  status TEXT NOT NULL DEFAULT 'created',
  txid TEXT,
  approved_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pi_payments_status_check CHECK (status IN ('created','approved','completed','cancelled','error'))
);

GRANT SELECT ON public.pi_payments TO authenticated;
GRANT ALL ON public.pi_payments TO service_role;

ALTER TABLE public.pi_payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own pi payments"
  ON public.pi_payments FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS pi_payments_user_idx ON public.pi_payments(user_id, created_at DESC);

-- 4. Activation function (service-role only, idempotent on pi_payment_id)
CREATE OR REPLACE FUNCTION public.activate_pi_grant(
  _user_id UUID,
  _pi_payment_id TEXT,
  _amount NUMERIC,
  _txid TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _existing UUID;
  _grant_id UUID;
  _expires TIMESTAMPTZ;
BEGIN
  SELECT id INTO _existing FROM public.premium_grants WHERE pi_payment_id = _pi_payment_id;
  IF _existing IS NOT NULL THEN
    RETURN _existing;
  END IF;

  _expires := now() + INTERVAL '1 month';

  INSERT INTO public.premium_grants (
    creator_id, grant_type, pi_payment_id, amount_cents, currency, expires_at, is_active
  ) VALUES (
    _user_id, 'pi', _pi_payment_id, (ROUND(_amount * 10000000))::INTEGER, 'PI', _expires, true
  ) RETURNING id INTO _grant_id;

  UPDATE public.profiles
    SET is_premium = true,
        verified = true,
        verified_at = COALESCE(verified_at, now()),
        verification_status = 'approved',
        premium_expires_at = _expires
    WHERE id = _user_id;

  UPDATE public.pi_payments
    SET status = 'completed',
        txid = COALESCE(_txid, txid),
        completed_at = now(),
        updated_at = now()
    WHERE pi_payment_id = _pi_payment_id;

  RETURN _grant_id;
END;
$function$;
