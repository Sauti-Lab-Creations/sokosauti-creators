
-- 1) Lock down SECURITY DEFINER functions: revoke from anon/public; keep service_role and authenticated where the function self-checks auth.uid().
REVOKE EXECUTE ON FUNCTION public.increment_post_views(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.approved_verified_count() FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.request_verification(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approved_verified_count() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated, service_role;

-- 2) Prevent privilege escalation: users cannot change sensitive profile fields.
CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- service_role (admin client) bypasses this trigger
  IF current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    RETURN NEW;
  END IF;
  NEW.verified := OLD.verified;
  NEW.is_premium := OLD.is_premium;
  NEW.tier := OLD.tier;
  NEW.verification_status := OLD.verification_status;
  NEW.verified_at := OLD.verified_at;
  NEW.verification_requested_at := OLD.verification_requested_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_protect_sensitive ON public.profiles;
CREATE TRIGGER profiles_protect_sensitive
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_profile_sensitive_fields();
