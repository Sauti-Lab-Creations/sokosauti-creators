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
  _network TEXT;
BEGIN
  SELECT lower(network) INTO _network
  FROM public.pi_payments
  WHERE pi_payment_id = _pi_payment_id
    AND user_id = _user_id;

  IF _network IS NULL THEN
    RAISE EXCEPTION 'Pi payment record not found';
  END IF;

  IF _network <> 'mainnet' THEN
    RAISE EXCEPTION 'Testnet payments cannot activate Premium';
  END IF;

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

REVOKE ALL ON FUNCTION public.activate_pi_grant(UUID, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_pi_grant(UUID, TEXT, NUMERIC, TEXT) TO service_role;