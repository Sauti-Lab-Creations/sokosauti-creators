
-- Extend beta50 grants from 1 month to 1 year: update function + backfill existing grants
CREATE OR REPLACE FUNCTION public.claim_beta50_slot(_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _existing UUID;
  _count INTEGER;
  _expires TIMESTAMPTZ;
BEGIN
  IF auth.uid() <> _user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('beta50_slot'));

  SELECT id INTO _existing FROM public.promo_redemptions
    WHERE code = 'betacreator-50' AND user_id = _user_id;
  IF _existing IS NOT NULL THEN
    RETURN 'already_claimed';
  END IF;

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

  _expires := now() + INTERVAL '1 year';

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
$function$;

-- Backfill: extend existing beta50 grants to granted_at + 1 year
UPDATE public.premium_grants
  SET expires_at = granted_at + INTERVAL '1 year'
  WHERE grant_type = 'promo_beta50';

-- Sync profile expiry from most recent active grant
UPDATE public.profiles p
  SET premium_expires_at = g.expires_at,
      is_premium = true
  FROM public.premium_grants g
  WHERE g.creator_id = p.id
    AND g.grant_type = 'promo_beta50'
    AND g.is_active = true
    AND g.cancelled_at IS NULL
    AND g.expires_at > now();
