-- 1. Escrow state rows belong to one creator; stop broadcasting them to everyone.
ALTER TABLE public.collab_escrow_state
  ADD COLUMN IF NOT EXISTS creator_id uuid REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS collab_escrow_state_creator_idx
  ON public.collab_escrow_state(creator_id);

DROP POLICY IF EXISTS "Signed-in creators can read campaign funding state" ON public.collab_escrow_state;

CREATE POLICY "Creators read own escrow state"
ON public.collab_escrow_state
FOR SELECT TO authenticated
USING (creator_id = auth.uid());

-- 2. billing_email is PII: only the service role (server functions) reads/writes it.
REVOKE SELECT (billing_email) ON public.profiles FROM anon, authenticated;
REVOKE UPDATE (billing_email) ON public.profiles FROM anon, authenticated;
REVOKE INSERT (billing_email) ON public.profiles FROM anon, authenticated;
