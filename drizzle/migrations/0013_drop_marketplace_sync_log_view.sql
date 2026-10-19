-- Directory rename, stage 3: drop the marketplace_sync_log view.
--
-- 0012 renamed the table to directory_sync_log and kept public.marketplace_sync_log
-- as a view over it for the build from before the rename. Every build since writes
-- directory_sync_log, so nothing uses the view any more. Apply any time after 0012,
-- once such a build is published; the table and its rows are untouched. Without
-- 0012 the old name is still the table itself and this fails without changing
-- anything: apply 0012 first. Safe to re-run.
--
-- Manual verification (as postgres):
--   SELECT to_regclass('public.marketplace_sync_log');  -- expect NULL
--   SELECT to_regclass('public.directory_sync_log');    -- expect directory_sync_log

DROP VIEW IF EXISTS public.marketplace_sync_log;

NOTIFY pgrst, 'reload schema';
