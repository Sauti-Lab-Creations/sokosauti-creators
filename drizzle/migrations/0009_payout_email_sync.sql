CREATE TABLE public.payout_email_sync (
  creator_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.payout_email_sync TO service_role;
ALTER TABLE public.payout_email_sync ENABLE ROW LEVEL SECURITY;