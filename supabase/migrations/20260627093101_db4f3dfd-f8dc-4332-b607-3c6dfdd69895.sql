
CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Allow service_role and trusted database roles (used by SECURITY DEFINER
  -- functions like claim_beta50_slot / activate_paid_grant / sync_profile_from_grant)
  IF current_setting('request.jwt.claim.role', true) = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin', 'service_role')
  THEN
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

-- Re-run backfill now that the trigger allows it
UPDATE public.profiles p
SET is_premium = true,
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
WHERE p.id = g.creator_id;
