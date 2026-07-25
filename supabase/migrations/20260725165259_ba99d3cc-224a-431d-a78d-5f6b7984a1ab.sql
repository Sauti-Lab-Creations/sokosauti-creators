ALTER TABLE public.profiles
ADD COLUMN IF NOT EXISTS handle_updated_at timestamptz;

COMMENT ON COLUMN public.profiles.handle_updated_at IS 'Tracks the last time a creator changed their username so changes can be limited to once per month.';