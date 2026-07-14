CREATE OR REPLACE FUNCTION public.protect_profile_sensitive_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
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
  NEW.disabled := OLD.disabled;
  RETURN NEW;
END;
$function$;