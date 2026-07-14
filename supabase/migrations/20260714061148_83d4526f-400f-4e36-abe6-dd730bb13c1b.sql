CREATE TABLE public.video_normalization_claims (
  post_id uuid PRIMARY KEY REFERENCES public.posts(id) ON DELETE CASCADE,
  claimed_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  claim_token uuid NOT NULL DEFAULT gen_random_uuid(),
  source_size bigint,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

GRANT ALL ON public.video_normalization_claims TO service_role;

ALTER TABLE public.video_normalization_claims ENABLE ROW LEVEL SECURITY;

-- No policies: table is accessed exclusively by trusted server functions
-- using the service-role client. authenticated/anon have no grants and
-- cannot read or write claims directly.

CREATE INDEX video_normalization_claims_expires_at_idx
  ON public.video_normalization_claims (expires_at);