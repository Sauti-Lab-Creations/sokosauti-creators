
-- Trigger to keep profiles.is_premium / verified / premium_expires_at in sync with premium_grants
CREATE OR REPLACE FUNCTION public.sync_profile_from_grant()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _active RECORD;
  _uid UUID := COALESCE(NEW.creator_id, OLD.creator_id);
BEGIN
  SELECT expires_at INTO _active FROM public.premium_grants
    WHERE creator_id = _uid AND is_active = true AND cancelled_at IS NULL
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
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_from_grant ON public.premium_grants;
CREATE TRIGGER trg_sync_profile_from_grant
  AFTER INSERT OR UPDATE ON public.premium_grants
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_from_grant();

-- Backfill: any creator with an active grant gets the right profile flags
UPDATE public.profiles p SET
  is_premium = true,
  verified = true,
  verification_status = 'approved',
  verified_at = COALESCE(p.verified_at, now()),
  premium_expires_at = g.expires_at
FROM (
  SELECT DISTINCT ON (creator_id) creator_id, expires_at
  FROM public.premium_grants
  WHERE is_active = true AND cancelled_at IS NULL AND expires_at > now()
  ORDER BY creator_id, granted_at DESC
) g
WHERE p.id = g.creator_id
  AND (p.is_premium IS DISTINCT FROM true OR p.verified IS DISTINCT FROM true
       OR p.premium_expires_at IS DISTINCT FROM g.expires_at);
