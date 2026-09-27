CREATE TABLE public.brand_identities (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  sokosauti_brand_user_id text NOT NULL UNIQUE,
  brand_username text NOT NULL,
  business_name text NOT NULL,
  logo_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT brand_identities_username_format CHECK (brand_username ~ '^[a-z0-9_]{2,40}$')
);
GRANT SELECT ON public.brand_identities TO authenticated;
GRANT ALL ON public.brand_identities TO service_role;
ALTER TABLE public.brand_identities ENABLE ROW LEVEL SECURITY;
CREATE POLICY brand_identities_select_own ON public.brand_identities FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE UNIQUE INDEX brand_identities_username_lower_uniq ON public.brand_identities (lower(brand_username));

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS external_id text;
CREATE UNIQUE INDEX IF NOT EXISTS messages_external_id_uniq ON public.messages (external_id) WHERE external_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.protect_brand_profile_handle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) <> 'service_role'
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
DROP TRIGGER IF EXISTS trg_protect_brand_profile_handle ON public.profiles;
CREATE TRIGGER trg_protect_brand_profile_handle
BEFORE INSERT OR UPDATE OF handle ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_brand_profile_handle();

CREATE OR REPLACE FUNCTION public.protect_brand_identity_username()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.brand_username := lower(NEW.brand_username);
  IF EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE lower(p.handle) = lower(NEW.brand_username)
      AND p.id <> NEW.user_id
  ) THEN
    RAISE EXCEPTION 'That username is already owned by another account';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_brand_identity_username() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.protect_brand_identity_username() TO service_role;
DROP TRIGGER IF EXISTS trg_protect_brand_identity_username ON public.brand_identities;
CREATE TRIGGER trg_protect_brand_identity_username
BEFORE INSERT OR UPDATE OF brand_username ON public.brand_identities
FOR EACH ROW EXECUTE FUNCTION public.protect_brand_identity_username();