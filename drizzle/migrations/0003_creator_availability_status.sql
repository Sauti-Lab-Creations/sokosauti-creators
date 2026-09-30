ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS availability_status text NOT NULL DEFAULT 'available';
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_availability_status_check
  CHECK (availability_status IN ('available','busy','unavailable'));