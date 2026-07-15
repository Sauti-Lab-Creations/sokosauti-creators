
-- Admin roles infrastructure
CREATE TYPE public.app_role AS ENUM ('admin', 'moderator', 'user');

CREATE TABLE public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  role public.app_role NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);

GRANT SELECT ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own roles"
  ON public.user_roles FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;

-- Audit view: one row per betacreator-50 redemption with recipient + expiry
CREATE OR REPLACE VIEW public.beta50_audit_log AS
SELECT
  pr.id AS redemption_id,
  pr.user_id,
  pr.redeemed_at,
  p.handle,
  p.display_name,
  au.email,
  pg.id AS grant_id,
  pg.expires_at,
  pg.granted_at,
  pg.is_active,
  pg.cancelled_at
FROM public.promo_redemptions pr
LEFT JOIN public.profiles p ON p.id = pr.user_id
LEFT JOIN auth.users au ON au.id = pr.user_id
LEFT JOIN LATERAL (
  SELECT * FROM public.premium_grants
   WHERE creator_id = pr.user_id AND grant_type = 'promo_beta50'
   ORDER BY granted_at DESC LIMIT 1
) pg ON true
WHERE pr.code = 'betacreator-50';

REVOKE ALL ON public.beta50_audit_log FROM anon, authenticated;
GRANT SELECT ON public.beta50_audit_log TO service_role;
