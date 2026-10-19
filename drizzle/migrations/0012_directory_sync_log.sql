-- Directory rename, stage 1: marketplace_sync_log becomes directory_sync_log.
--
-- Apply right BEFORE publishing the app build that writes directory_sync_log.
-- The previous build keeps working after this: it still reads and inserts
-- public.marketplace_sync_log, which becomes a simple auto-updatable view over the
-- renamed table, so its rows land in directory_sync_log (column defaults apply).
-- (Published before this migration, the new build still pushes listings; only its
-- sync log rows are lost and Settings shows the listing as pending.)
-- Stage 3 of the rename drops the view. Safe to re-run.
--
-- Manual verification (as postgres; rolled back):
--   BEGIN;
--   INSERT INTO public.marketplace_sync_log (creator_id, event, status_code, attempt)
--   VALUES (NULL, 'upserted', 200, 1) RETURNING id, sent_at;      -- defaults filled
--   SELECT count(*) FROM public.directory_sync_log WHERE creator_id IS NULL
--      AND event = 'upserted' AND sent_at > now() - interval '1 minute';  -- expect >= 1
--   ROLLBACK;

-- 1. Rename the table (only while the old name is still the table itself).
DO $$
BEGIN
  IF to_regclass('public.directory_sync_log') IS NULL
     AND EXISTS (
       SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'marketplace_sync_log' AND c.relkind = 'r'
     ) THEN
    ALTER TABLE public.marketplace_sync_log RENAME TO directory_sync_log;
  END IF;
  IF EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conrelid = to_regclass('public.directory_sync_log')
          AND conname = 'marketplace_sync_log_pkey'
     ) THEN
    ALTER TABLE public.directory_sync_log
      RENAME CONSTRAINT marketplace_sync_log_pkey TO directory_sync_log_pkey;
  END IF;
END;
$$;

-- A database that never had the old table gets the same definition.
CREATE TABLE IF NOT EXISTS public.directory_sync_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id UUID,
  event TEXT NOT NULL,
  status_code INTEGER,
  response_body TEXT,
  attempt INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Same access as the original table: service_role only, RLS on, no policies.
GRANT ALL ON public.directory_sync_log TO service_role;
ALTER TABLE public.directory_sync_log ENABLE ROW LEVEL SECURITY;

-- 3. The old name, for the previous build. security_invoker keeps the table's RLS
--    in force through the view; it is granted to service_role only, like the table.
DO $$
BEGIN
  IF to_regclass('public.marketplace_sync_log') IS NULL
     OR EXISTS (
       SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'marketplace_sync_log' AND c.relkind = 'v'
     ) THEN
    CREATE OR REPLACE VIEW public.marketplace_sync_log
      WITH (security_invoker = true)
      AS SELECT * FROM public.directory_sync_log;
  ELSE
    RAISE EXCEPTION 'public.marketplace_sync_log exists and is not a view; resolve it by hand';
  END IF;
END;
$$;
REVOKE ALL ON public.marketplace_sync_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.marketplace_sync_log TO service_role;

NOTIFY pgrst, 'reload schema';
