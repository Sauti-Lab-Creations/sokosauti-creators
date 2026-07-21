CREATE OR REPLACE FUNCTION public.sync_profile_from_grant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _active RECORD;
  _uid UUID := COALESCE(NEW.creator_id, OLD.creator_id);
BEGIN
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

-- Backfill: anyone with an active, non-expired grant should be premium,
-- even if they cancelled auto-renewal.
UPDATE public.profiles p
SET is_premium = true,
    verified = true,
    verification_status = 'approved',
    verified_at = COALESCE(p.verified_at, now()),
    premium_expires_at = g.expires_at
FROM public.premium_grants g
WHERE g.creator_id = p.id
  AND g.is_active = true
  AND g.expires_at > now()
  AND (p.is_premium IS DISTINCT FROM true OR p.premium_expires_at IS DISTINCT FROM g.expires_at);