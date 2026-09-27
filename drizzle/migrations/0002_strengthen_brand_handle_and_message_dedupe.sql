CREATE UNIQUE INDEX IF NOT EXISTS messages_external_id_full_uniq ON public.messages (external_id);

CREATE OR REPLACE FUNCTION public.protect_brand_profile_handle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role'
     AND TG_OP = 'UPDATE'
     AND EXISTS (SELECT 1 FROM public.brand_identities WHERE user_id = OLD.id)
     AND NEW.handle IS DISTINCT FROM OLD.handle THEN
    RAISE EXCEPTION 'Brand usernames are managed on SokoSauti.com';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.brand_identities b
    WHERE lower(b.brand_username) = lower(NEW.handle)
      AND b.user_id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'That username is reserved by a linked brand';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_brand_profile_handle() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.protect_brand_profile_handle() TO service_role;