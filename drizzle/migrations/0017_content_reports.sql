-- 0017: in-app reports and account suspensions (Google Play Child Safety Standards).
--
-- What it adds:
--   1. content_reports: one row per report a signed-in user sends from the app (a post, comment,
--      profile, chat, story, or a concern not tied to one item). The server function
--      submitReport (src/lib/reports.functions.ts) writes it with the service role, after it has
--      checked the reporter can see the item, and keeps a copy of the reported item in `snapshot`
--      and its storage paths in `evidence_paths`, so the record survives the item being deleted.
--   2. account_suspensions: accounts a moderator suspended from /admin/reports. Profile lookups
--      and search leave these accounts out; sign-in is blocked by an Auth ban set by the same
--      action (src/lib/reports.server.ts).
--   3. queue_account_storage (migration 0016) keeps the files named in an open or actioned
--      child-safety report when the reported account is deleted, so the evidence stays available
--      for the authorities. Everything else in the function is unchanged.
--   4. The moderator role for SokoSauti's safety contact account (wambani@sokosauti.com), so it can
--      open /admin/reports. Nothing happens if that account does not exist.
--
-- Both tables are service_role only: no client reads or writes them directly.
--
-- Rollback (in order):
--   DROP TABLE IF EXISTS public.account_suspensions;
--   DROP TABLE IF EXISTS public.content_reports;
--   re-run the queue_account_storage definition from 0016;
--   DELETE FROM public.user_roles r USING auth.users u
--    WHERE u.id = r.user_id AND lower(u.email) = 'wambani@sokosauti.com' AND r.role = 'moderator';

-- 1. Reports.
CREATE TABLE IF NOT EXISTS public.content_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  target_type text NOT NULL,
  target_id uuid,
  -- No foreign key: the record stays when the reported account or item is deleted.
  target_owner_id uuid,
  reason text NOT NULL,
  details text,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidence_paths text[] NOT NULL DEFAULT '{}'::text[],
  status text NOT NULL DEFAULT 'open',
  action_taken text,
  admin_note text,
  authority_reference text,
  reviewed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT content_reports_target_type_check
    CHECK (target_type IN ('post', 'comment', 'profile', 'message', 'conversation', 'story', 'other')),
  CONSTRAINT content_reports_target_id_check CHECK ((target_type = 'other') = (target_id IS NULL)),
  CONSTRAINT content_reports_reason_check
    CHECK (reason IN ('child_safety', 'sexual', 'harassment', 'violence', 'scam', 'impersonation', 'other')),
  CONSTRAINT content_reports_status_check CHECK (status IN ('open', 'actioned', 'dismissed')),
  CONSTRAINT content_reports_action_check
    CHECK (action_taken IS NULL OR action_taken IN ('removed', 'suspended', 'dismissed', 'reported_to_authorities')),
  CONSTRAINT content_reports_details_length CHECK (details IS NULL OR char_length(details) <= 1000),
  CONSTRAINT content_reports_note_length CHECK (admin_note IS NULL OR char_length(admin_note) <= 2000),
  CONSTRAINT content_reports_reference_length
    CHECK (authority_reference IS NULL OR char_length(authority_reference) <= 200)
);

-- The review queue: open reports, child safety first (src/lib/reports.server.ts sorts), newest first.
CREATE INDEX IF NOT EXISTS content_reports_status_created_idx
  ON public.content_reports (status, created_at DESC);
-- The per-reporter rate limit.
CREATE INDEX IF NOT EXISTS content_reports_reporter_created_idx
  ON public.content_reports (reporter_id, created_at DESC);
-- The evidence hold in queue_account_storage.
CREATE INDEX IF NOT EXISTS content_reports_child_safety_evidence_idx
  ON public.content_reports USING gin (evidence_paths)
  WHERE reason = 'child_safety';
-- One open report per reporter, item and reason: a second tap is not a second report.
CREATE UNIQUE INDEX IF NOT EXISTS content_reports_open_once_idx
  ON public.content_reports (reporter_id, target_type, target_id, reason)
  WHERE status = 'open' AND target_id IS NOT NULL;

ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_reports FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.content_reports TO service_role;

-- 2. Suspensions.
CREATE TABLE IF NOT EXISTS public.account_suspensions (
  user_id uuid PRIMARY KEY,
  report_id uuid REFERENCES public.content_reports (id) ON DELETE SET NULL,
  reason text NOT NULL,
  suspended_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_suspensions_reason_length CHECK (char_length(reason) BETWEEN 1 AND 200)
);

ALTER TABLE public.account_suspensions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_suspensions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.account_suspensions TO service_role;

-- 3. queue_account_storage from 0016, with one more condition: a file named in an open or
--    actioned child-safety report is not queued.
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
     AND NOT EXISTS (
           SELECT 1
             FROM public.content_reports r
            WHERE r.reason = 'child_safety'
              AND r.status <> 'dismissed'
              AND r.evidence_paths @> ARRAY[o.name])
  ON CONFLICT (bucket_id, path) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('storage_objects_queued', v_n);
END;
$$;
ALTER FUNCTION public.queue_account_storage(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.queue_account_storage(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 4. The safety contact's account reviews reports.
INSERT INTO public.user_roles (user_id, role)
SELECT u.id, 'moderator'::public.app_role
  FROM auth.users u
 WHERE lower(u.email) = 'wambani@sokosauti.com'
ON CONFLICT (user_id, role) DO NOTHING;
