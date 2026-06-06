
-- follows
CREATE TABLE public.follows (
  follower_id uuid NOT NULL,
  following_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, following_id),
  CHECK (follower_id <> following_id)
);
CREATE INDEX follows_following_idx ON public.follows(following_id);
CREATE INDEX follows_follower_idx ON public.follows(follower_id);

GRANT SELECT ON public.follows TO anon, authenticated;
GRANT INSERT, DELETE ON public.follows TO authenticated;
GRANT ALL ON public.follows TO service_role;

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;

CREATE POLICY follows_read_all ON public.follows FOR SELECT USING (true);
CREATE POLICY follows_insert_own ON public.follows FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = follower_id);
CREATE POLICY follows_delete_own ON public.follows FOR DELETE TO authenticated
  USING (auth.uid() = follower_id);

-- premium + verification flags on profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_premium boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS verification_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_verification_status_chk
  CHECK (verification_status IN ('none','pending','approved','rejected'));

-- helper: count of approved founding verifications
CREATE OR REPLACE FUNCTION public.approved_verified_count()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT COUNT(*)::int FROM public.profiles WHERE verified = true; $$;

GRANT EXECUTE ON FUNCTION public.approved_verified_count() TO anon, authenticated;

-- request_verification: auto-approves for first 100, else marks pending
CREATE OR REPLACE FUNCTION public.request_verification(_user_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  cnt int;
  new_status text;
BEGIN
  IF auth.uid() <> _user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT COUNT(*) INTO cnt FROM public.profiles WHERE verified = true;
  IF cnt < 100 THEN
    UPDATE public.profiles
      SET verified = true, verification_status = 'approved',
          verification_requested_at = now(), verified_at = now()
      WHERE id = _user_id;
    new_status := 'approved';
  ELSE
    UPDATE public.profiles
      SET verification_status = 'pending', verification_requested_at = now()
      WHERE id = _user_id AND verified = false;
    new_status := 'pending';
  END IF;
  RETURN new_status;
END; $$;

GRANT EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated;
