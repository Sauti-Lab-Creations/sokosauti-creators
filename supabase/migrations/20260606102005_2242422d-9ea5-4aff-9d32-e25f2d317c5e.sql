ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS accepted_privacy_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS accepted_terms_at timestamp with time zone;