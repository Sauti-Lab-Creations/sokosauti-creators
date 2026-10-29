-- 0018: review fixes for in-app reports (migration 0017).
--
-- 1. safety-evidence: a private bucket for copies of reported files. It has no storage policies, so
--    only the service role reads or writes it, and the reported user cannot delete or replace a
--    copy. submitReport (src/lib/reports.server.ts) copies every reported file into it when the
--    report is made; the moderator page shows the copies through short-lived signed URLs.
-- 2. content_reports.evidence_copies (the private copies) and content_reports.history (every
--    moderator action, oldest first). record_report_action writes an action atomically and refuses
--    to dismiss a report that is no longer open.
-- 3. The hourly report limit (10 per account) is enforced in the database: a BEFORE INSERT trigger
--    takes a per-reporter advisory lock and counts, so parallel requests cannot pass it.
-- 4. A suspended account (account_suspensions) cannot create posts, stories, comments or messages,
--    whichever path the write comes from (the app, PostgREST with a still-valid token, or the
--    SokoSauti message relay), cannot change its own name, handle, bio, avatar or cover, and cannot
--    upload or replace files in storage. The suspension row is written first, so these hold from
--    the moment a moderator suspends; the service role still clears the profile afterwards.
-- 5. revoke_user_sessions ends an account's sessions (suspension). account_storage_paths lists an
--    account's public files (the same set queue_account_storage queues) so a suspension can copy
--    them into evidence before they are queued for deletion.
-- 6. queue_account_storage goes back to its 0016 definition. 0017 kept reported files in the public
--    bucket when the account was deleted; the private copies now serve as the evidence, so the
--    public originals are deleted with the account like every other file.
--
-- Everything is service_role only. Re-running the file is safe.
--
-- Rollback, as one transaction (psql -1 -v ON_ERROR_STOP=1), in this order:
--   re-run the queue_account_storage definition from 0017;
--   DROP TRIGGER IF EXISTS reject_suspended_author ON public.posts;  (and on stories, comments,
--     messages) and DROP TRIGGER IF EXISTS reject_suspended_profile_edit ON public.profiles;
--   DROP TRIGGER IF EXISTS content_reports_rate_limit ON public.content_reports;
--   DROP POLICY IF EXISTS suspended_no_upload ON storage.objects;
--   DROP POLICY IF EXISTS suspended_no_update ON storage.objects;
--   DROP FUNCTION IF EXISTS public.account_storage_paths(uuid), public.is_suspended(uuid),
--     public.revoke_user_sessions(uuid), public.record_report_action(uuid, uuid, text, text, text, text),
--     public.reject_suspended_author(), public.reject_suspended_profile_edit(),
--     public.content_reports_rate_limit();
--   ALTER TABLE public.content_reports DROP COLUMN IF EXISTS history, DROP COLUMN IF EXISTS evidence_copies;
--   restore content_reports_action_check from 0017.
--   The safety-evidence bucket and its objects are left in place: they are evidence.
-- (0017's own rollback note lists DROP TABLE before the function; run the function first.)

-- 1. The private evidence bucket.
INSERT INTO storage.buckets (id, name, public)
VALUES ('safety-evidence', 'safety-evidence', false)
ON CONFLICT (id) DO UPDATE SET public = false;

-- 2. Copies and history.
ALTER TABLE public.content_reports
  ADD COLUMN IF NOT EXISTS evidence_copies text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS history jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.content_reports
  DROP CONSTRAINT IF EXISTS content_reports_action_check,
  ADD CONSTRAINT content_reports_action_check
    CHECK (action_taken IS NULL
           OR action_taken IN ('removed', 'suspended', 'dismissed', 'reported_to_authorities', 'escalated'));

-- One moderator action: locks the report, refuses to dismiss one that is not open, sets the status
-- (dismissed -> dismissed, escalated -> unchanged, anything else -> actioned), keeps the latest
-- action, note and authority reference on the row, and appends the action to history.
CREATE OR REPLACE FUNCTION public.record_report_action(
  _report_id uuid,
  _moderator uuid,
  _action text,
  _note text,
  _reference text,
  _detail text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status text;
  v_new_status text;
  v_reason text;
BEGIN
  SELECT status, reason INTO v_status, v_reason
    FROM public.content_reports WHERE id = _report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'report_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF _action NOT IN ('removed', 'suspended', 'dismissed', 'reported_to_authorities', 'escalated') THEN
    RAISE EXCEPTION 'unknown_action' USING ERRCODE = '22023';
  END IF;
  IF v_status = 'dismissed' THEN
    -- Dismissal deletes the report's evidence copies; a dismissed report takes no more actions.
    RAISE EXCEPTION 'report_dismissed' USING ERRCODE = 'P0001';
  END IF;
  IF _action = 'dismissed' AND v_status <> 'open' THEN
    RAISE EXCEPTION 'report_not_open' USING ERRCODE = 'P0001';
  END IF;
  v_new_status := CASE _action WHEN 'dismissed' THEN 'dismissed' WHEN 'escalated' THEN v_status ELSE 'actioned' END;

  UPDATE public.content_reports
     SET status = v_new_status,
         action_taken = _action,
         reason = CASE WHEN _action = 'escalated' THEN 'child_safety' ELSE reason END,
         reviewed_by = _moderator,
         reviewed_at = now(),
         admin_note = COALESCE(NULLIF(btrim(_note), ''), admin_note),
         authority_reference = CASE WHEN _action = 'reported_to_authorities'
                                    THEN left(btrim(_reference), 200) ELSE authority_reference END,
         history = history || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
           'action', _action,
           'by', _moderator,
           'at', now(),
           'note', NULLIF(btrim(_note), ''),
           'reference', CASE WHEN _action = 'reported_to_authorities' THEN left(btrim(_reference), 200) END,
           'detail', NULLIF(btrim(_detail), ''),
           'reason_was', CASE WHEN _action = 'escalated' THEN v_reason END)))
   WHERE id = _report_id;
  RETURN jsonb_build_object('status', v_new_status, 'action_taken', _action);
EXCEPTION
  WHEN unique_violation THEN
    -- Escalating while the same person already has an open child-safety report on the item.
    RAISE EXCEPTION 'child_safety_already_open' USING ERRCODE = 'P0001';
END;
$$;
REVOKE ALL ON FUNCTION public.record_report_action(uuid, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_report_action(uuid, uuid, text, text, text, text) TO service_role;

-- 3. The hourly limit, atomically. REPORTS_PER_HOUR in src/lib/reports.server.ts is the same 10.
CREATE OR REPLACE FUNCTION public.content_reports_rate_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.reporter_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('content_reports:' || NEW.reporter_id::text, 0));
  IF (SELECT count(*) FROM public.content_reports
       WHERE reporter_id = NEW.reporter_id
         AND created_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'report_rate_limited' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS content_reports_rate_limit ON public.content_reports;
CREATE TRIGGER content_reports_rate_limit
  BEFORE INSERT ON public.content_reports
  FOR EACH ROW EXECUTE FUNCTION public.content_reports_rate_limit();

-- 4. A suspended account cannot publish. TG_ARGV[0] names the author column.
CREATE OR REPLACE FUNCTION public.reject_suspended_author()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_author uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
BEGIN
  IF v_author IS NOT NULL AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = v_author) THEN
    RAISE EXCEPTION 'account_suspended' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.reject_suspended_author() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_suspended_author() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reject_suspended_author ON public.posts;
CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('creator_id');
DROP TRIGGER IF EXISTS reject_suspended_author ON public.stories;
CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('user_id');
DROP TRIGGER IF EXISTS reject_suspended_author ON public.comments;
CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('user_id');
DROP TRIGGER IF EXISTS reject_suspended_author ON public.messages;
CREATE TRIGGER reject_suspended_author BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_author('sender_id');

-- Blocks the account's own edits (a signed-in request, auth.uid() set); the service role, which
-- clears the profile on suspension, is not blocked. Billing and settings columns stay writable.
CREATE OR REPLACE FUNCTION public.reject_suspended_profile_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND (NEW.display_name, NEW.handle, NEW.bio, NEW.avatar_url, NEW.cover_url)
       IS DISTINCT FROM (OLD.display_name, OLD.handle, OLD.bio, OLD.avatar_url, OLD.cover_url)
     AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = OLD.id) THEN
    RAISE EXCEPTION 'account_suspended' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.reject_suspended_profile_edit() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_suspended_profile_edit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS reject_suspended_profile_edit ON public.profiles;
CREATE TRIGGER reject_suspended_profile_edit BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.reject_suspended_profile_edit();

-- 5. Ending sessions, and queuing a suspended account's public files.
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_n integer := 0;
BEGIN
  IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.refresh_tokens WHERE user_id = $1' USING _user_id::text;
  END IF;
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.sessions WHERE user_id = $1' USING _user_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  RETURN v_n;
END;
$$;
ALTER FUNCTION public.revoke_user_sessions(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;

-- The account's public files: the same set queue_account_storage queues (its folders, avatars, and
-- the normalised trailers of its posts kept in a helper's folder), minus files another account's
-- post still uses.
CREATE OR REPLACE FUNCTION public.account_storage_paths(_user_id uuid)
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT o.name
    FROM storage.objects o
   WHERE o.bucket_id IN ('creator-media')
     AND (starts_with(o.name, _user_id::text || '/')
          OR starts_with(o.name, 'avatars/' || _user_id::text || '/')
          OR o.name IN (SELECT t.trailer_url
                          FROM public.posts t
                         WHERE t.creator_id = _user_id
                           AND t.video_normalized
                           AND t.trailer_url ~ '^[0-9a-f-]{36}/[0-9]+-norm\.mp4$'))
     AND NOT EXISTS (
           SELECT 1
             FROM public.posts p
            CROSS JOIN LATERAL unnest(ARRAY[p.cover_url, p.media_url, p.trailer_url] || p.slides) AS u(path)
            WHERE p.creator_id <> _user_id
              AND u.path = o.name)
   ORDER BY o.name
$$;
ALTER FUNCTION public.account_storage_paths(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.account_storage_paths(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_storage_paths(uuid) TO service_role;
DROP FUNCTION IF EXISTS public.queue_suspended_account_storage(uuid);

-- Storage writes: a suspended account cannot upload or replace files. account_suspensions is not
-- readable by clients, so the policies call a definer function.
CREATE OR REPLACE FUNCTION public.is_suspended(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT _user_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = _user_id)
$$;
ALTER FUNCTION public.is_suspended(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_suspended(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_suspended(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS suspended_no_upload ON storage.objects;
CREATE POLICY suspended_no_upload ON storage.objects
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT public.is_suspended(auth.uid()));
DROP POLICY IF EXISTS suspended_no_update ON storage.objects;
CREATE POLICY suspended_no_update ON storage.objects
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT public.is_suspended(auth.uid()))
  WITH CHECK (NOT public.is_suspended(auth.uid()));

-- 6. queue_account_storage as in 0016 (no hold on public originals).
CREATE OR REPLACE FUNCTION public.queue_account_storage(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_n bigint;
BEGIN
  INSERT INTO public.storage_cleanup_queue (bucket_id, path)
  SELECT o.bucket_id, o.name
    FROM storage.objects o
   WHERE o.bucket_id IN ('creator-media')
     AND (starts_with(o.name, _user_id::text || '/')
          OR starts_with(o.name, 'avatars/' || _user_id::text || '/')
          OR o.name IN (SELECT t.trailer_url
                          FROM public.posts t
                         WHERE t.creator_id = _user_id
                           AND t.video_normalized
                           AND t.trailer_url ~ '^[0-9a-f-]{36}/[0-9]+-norm\.mp4$'))
     AND NOT EXISTS (
           SELECT 1
             FROM public.posts p
            CROSS JOIN LATERAL unnest(ARRAY[p.cover_url, p.media_url, p.trailer_url] || p.slides) AS u(path)
            WHERE p.creator_id <> _user_id
              AND u.path = o.name)
  ON CONFLICT (bucket_id, path) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('storage_objects_queued', v_n);
END;
$$;
ALTER FUNCTION public.queue_account_storage(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.queue_account_storage(uuid) FROM PUBLIC, anon, authenticated, service_role;
