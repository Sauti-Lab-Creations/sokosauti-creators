-- NOT APPLIED: apply after the PR is merged, before publishing the app that uses it.
-- One-time codes that confirm a payout account change (src/lib/payout-stepup.server.ts; money
-- decision, 28 Oct 2026). One row per creator: the latest code's SHA-256 hash (never the code),
-- when it expires, how many tries it has had, and the send throttle (one a minute, 5 an hour).
-- Server-only: RLS on, no policies, no grants to anon or authenticated.
--
-- Applied by hand (never drizzle-kit migrate), as one transaction (psql -v ON_ERROR_STOP=1 -1, or
-- the SQL editor). Then record it in drizzle.__drizzle_migrations with created_at = 1794240300000
-- (its "when" in meta/_journal.json) and hash = the sha256 of this file as committed.
-- Order: apply it before publishing the build that asks for codes (payoutSendCode); a build
-- published first answers "couldn't send a code" until it is applied, and passwords still work.
CREATE TABLE IF NOT EXISTS public.payout_step_up_codes (
  creator_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at timestamptz NOT NULL DEFAULT now(),
  hour_started_at timestamptz NOT NULL DEFAULT now(),
  sends_this_hour integer NOT NULL DEFAULT 1 CHECK (sends_this_hour >= 0)
);
ALTER TABLE public.payout_step_up_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payout_step_up_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.payout_step_up_codes TO service_role;
