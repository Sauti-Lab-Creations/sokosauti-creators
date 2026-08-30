CREATE TABLE IF NOT EXISTS public.collab_escrow_state (
  booking_id TEXT PRIMARY KEY,
  contract_ref TEXT,
  escrow_id TEXT,
  escrow_status TEXT NOT NULL,
  can_upload_deliverables BOOLEAN NOT NULL DEFAULT false,
  amount NUMERIC,
  token TEXT,
  brand_name TEXT,
  brand_company TEXT,
  funded_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  raw JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS collab_escrow_state_contract_ref_idx ON public.collab_escrow_state (contract_ref);

GRANT SELECT ON public.collab_escrow_state TO authenticated;
GRANT ALL ON public.collab_escrow_state TO service_role;

ALTER TABLE public.collab_escrow_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Signed-in creators can read campaign funding state" ON public.collab_escrow_state;
CREATE POLICY "Signed-in creators can read campaign funding state"
ON public.collab_escrow_state FOR SELECT TO authenticated USING (true);

ALTER TABLE public.collab_escrow_state REPLICA IDENTITY FULL;
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.collab_escrow_state;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;