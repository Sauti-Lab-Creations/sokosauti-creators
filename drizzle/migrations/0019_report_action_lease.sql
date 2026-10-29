-- Third review of in-app reports (src/lib/reports.server.ts).
--
-- 1. One action at a time on a report. A suspension copies evidence for minutes before it records
--    itself, and a Dismiss running meanwhile deleted the copies the suspension was relying on.
--    Every moderator action, and a reporter adding to an open report, now holds a short lease on
--    the row (claim_report_action / release_report_action); a second one is refused with
--    report_busy until the first ends or its lease runs out. The token makes sure an action only
--    ever releases its own lease.
--    Leases are short and renewed while the work runs (extend_report_action), so an abandoned
--    one (a closed tab cancels the Worker) frees the report in minutes, and work that outlives
--    its lease stops before its next destructive step (lease_lost).
-- 2. pending_files: the files a takedown still owes (a copy failed, the per-run limit was reached,
--    or the file was found through rows the action then deleted, such as a post's normalised
--    trailer in a helper's folder). Saved before anything is deleted, so "Repeat" can reach them.
-- 3. takedown_started_at: set by Remove and Suspend before their first destructive step. Such a
--    report can no longer be dismissed (dismissal deletes the evidence copies, which may be the
--    only copies left).
-- 4. append_report_evidence: a new report's first evidence copies are merged in atomically (no
--    lease is held while they are made); refused while an action holds the lease, and on a
--    dismissed report (the caller deletes the copies it made).
-- 5. A suspended account can't delete what it posted while the evidence is being copied: a
--    restrictive storage DELETE policy, and BEFORE DELETE guards on its posts, stories, comments
--    and messages (its own signed-in requests only; the service role's moderation and account
--    deletion are not blocked).

ALTER TABLE public.content_reports
  ADD COLUMN IF NOT EXISTS working_until timestamptz,
  ADD COLUMN IF NOT EXISTS working_token uuid,
  ADD COLUMN IF NOT EXISTS pending_files text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS takedown_started_at timestamptz;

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

-- Renews the caller's lease for _seconds; lease_lost when another action has taken it.
CREATE OR REPLACE FUNCTION public.extend_report_action(_report_id uuid, _token uuid, _seconds integer)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.content_reports
     SET working_until = now() + make_interval(secs => GREATEST(1, LEAST(COALESCE(_seconds, 60), 3600)))
   WHERE id = _report_id AND working_token = _token;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lease_lost' USING ERRCODE = 'P0001';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.extend_report_action(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extend_report_action(uuid, uuid, integer) TO service_role;

-- Merges a new report's evidence copies, and the sources it could not copy, into the row:
-- 'ok', 'busy' (an action holds the lease: try again shortly) or 'dismissed' (delete the copies).
CREATE OR REPLACE FUNCTION public.append_report_evidence(
  _report_id uuid,
  _copies text[],
  _not_copied text[]
)
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
  v_until timestamptz;
BEGIN
  SELECT status, working_until INTO v_status, v_until
    FROM public.content_reports WHERE id = _report_id FOR UPDATE;
  IF NOT FOUND OR v_status = 'dismissed' THEN
    RETURN 'dismissed';
  END IF;
  IF v_until IS NOT NULL AND v_until > now() THEN
    RETURN 'busy';
  END IF;
  UPDATE public.content_reports
     SET evidence_copies = ARRAY(
           SELECT DISTINCT c FROM unnest(COALESCE(evidence_copies, '{}') || COALESCE(_copies, '{}')) AS c
         ),
         snapshot = CASE
           WHEN COALESCE(cardinality(_not_copied), 0) = 0 THEN snapshot
           ELSE jsonb_set(
             COALESCE(snapshot, '{}'::jsonb),
             '{evidence_not_copied}',
             to_jsonb(ARRAY(
               SELECT DISTINCT x FROM unnest(
                 ARRAY(SELECT jsonb_array_elements_text(
                   CASE WHEN jsonb_typeof(snapshot -> 'evidence_not_copied') = 'array'
                        THEN snapshot -> 'evidence_not_copied' ELSE '[]'::jsonb END))
                 || _not_copied) AS x
             ))
           )
         END
   WHERE id = _report_id;
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.append_report_evidence(uuid, text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.append_report_evidence(uuid, text[], text[]) TO service_role;

-- 5. Deletes by a suspended account's own signed-in requests.
DROP POLICY IF EXISTS suspended_no_delete ON storage.objects;
CREATE POLICY suspended_no_delete ON storage.objects
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT public.is_suspended(auth.uid()));

CREATE OR REPLACE FUNCTION public.reject_suspended_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'account_suspended' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;
ALTER FUNCTION public.reject_suspended_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_suspended_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reject_suspended_delete ON public.posts;
CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();
DROP TRIGGER IF EXISTS reject_suspended_delete ON public.stories;
CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();
DROP TRIGGER IF EXISTS reject_suspended_delete ON public.comments;
CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();
DROP TRIGGER IF EXISTS reject_suspended_delete ON public.messages;
CREATE TRIGGER reject_suspended_delete BEFORE DELETE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_delete();
