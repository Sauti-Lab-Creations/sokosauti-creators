-- Third review of in-app reports (src/lib/reports.server.ts).
--
-- 1. One action at a time on a report. A suspension copies evidence for minutes before it records
--    itself, and a Dismiss running meanwhile deleted the copies the suspension was relying on.
--    Every moderator action, and a reporter adding to an open report, now holds a short lease on
--    the row (claim_report_action / release_report_action); a second one is refused with
--    report_busy until the first ends or its lease runs out. The token makes sure an action only
--    ever releases its own lease.
-- 2. pending_files: the files a takedown still owes (a copy failed, the per-run limit was reached,
--    or the file was found through rows the action then deleted, such as a post's normalised
--    trailer in a helper's folder). Saved before anything is deleted, so "Repeat" can reach them.

ALTER TABLE public.content_reports
  ADD COLUMN IF NOT EXISTS working_until timestamptz,
  ADD COLUMN IF NOT EXISTS working_token uuid,
  ADD COLUMN IF NOT EXISTS pending_files text[] NOT NULL DEFAULT '{}';

-- Takes the lease for _seconds (1 s to 1 h) and returns the report's status. Refuses a missing
-- report (report_not_found) and one whose lease is still running (report_busy).
CREATE OR REPLACE FUNCTION public.claim_report_action(_report_id uuid, _seconds integer, _token uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
  v_until timestamptz;
BEGIN
  IF _token IS NULL THEN
    RAISE EXCEPTION 'token_required' USING ERRCODE = '22023';
  END IF;
  SELECT status, working_until INTO v_status, v_until
    FROM public.content_reports WHERE id = _report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_until IS NOT NULL AND v_until > now() THEN
    RAISE EXCEPTION 'report_busy' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.content_reports
     SET working_until = now() + make_interval(secs => GREATEST(1, LEAST(COALESCE(_seconds, 60), 3600))),
         working_token = _token
   WHERE id = _report_id;
  RETURN v_status;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_report_action(uuid, integer, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_report_action(uuid, integer, uuid) TO service_role;

-- Ends the lease, only if it is still the caller's.
CREATE OR REPLACE FUNCTION public.release_report_action(_report_id uuid, _token uuid)
RETURNS void
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  UPDATE public.content_reports
     SET working_until = NULL, working_token = NULL
   WHERE id = _report_id AND working_token = _token;
$$;
REVOKE ALL ON FUNCTION public.release_report_action(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_report_action(uuid, uuid) TO service_role;
