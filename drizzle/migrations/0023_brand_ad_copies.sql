-- 0023: the brands' Ad Manager copies (AD-SPEC phase 2, 3.5, with the owner's decisions O2 and D2).
--
-- A brand that saved an approved delivery in its SokoSauti Ad Manager gets a private copy of the
-- creator's files in this app's storage. SokoSauti's ad_assets row is the record (rights, runs,
-- review); this is the file and its safety state. The copy is made server-side inside this
-- project's storage (storage.copy from creator-media into the private brand-ads bucket), asked for
-- by SokoSauti on the signed route /api/public/sokosauti/ads (src/lib/brand-ads.server.ts), and
-- only the service role reads or writes it, so moderation, suspension and account deletion here
-- can reach it.
--
--   brand-ads (bucket)                 private, 500 MB a file like creator videos. No storage.objects
--                                      policy names it, so only the service role reaches it.
--                                      Paths: <sokosauti brand user id>/<asset id>/<role>-<n>-<hash>.<ext>.
--   brand_ad_copies                    one row per SokoSauti ad file. RLS on, no policies, service role
--                                      only. files: the copy's plan, [{role, index, path, source}].
--                                      A purged row stays as history (purged_reason).
--     creator_id                       ON DELETE SET NULL, not CASCADE (owner decision O2: when a
--                                      creator deletes their account, ads already running finish, for
--                                      30 days at most, then the copies go). The account's deletion
--                                      stamps creator_deleted_at (stamp_brand_ad_creator_deleted);
--                                      SokoSauti purges the copy through asset.delete once its last run
--                                      ends (at once while nothing runs), and the storage-cleanup cron
--                                      purges whatever is left 30 days after the deletion.
--   start_brand_ad_copy(...)           asset.save's plan: a new row, or a new plan for a row still
--                                      copying or failed. A ready copy answers as it is; a purged one is
--                                      never brought back. Stale planned files are queued.
--   finish_brand_ad_copy(uuid, jsonb)  the plan's files are all copied: ready. A copy purged meanwhile
--                                      queues the files that landed after its purge.
--   fail_brand_ad_copy(uuid, text)     a source file is gone: failed, and what was copied is queued.
--   purge_brand_ad_copy(...)           queues a copy's files and keeps the row as history. A report hold
--                                      (hold_until) refuses every purge but a moderator's. notice_reason
--                                      puts it on the asset.blocked outbox to SokoSauti. A copy purged,
--                                      failed or re-planned while still copying has its files queued an
--                                      hour later (LATE_COPY): a storage.copy asset.save stopped waiting
--                                      for may land after it, and the cleanup worker removes it then.
--   brand_ad_paths_in_use(text[])      the storage cleanup worker's in-use check for brand-ads: a path a
--                                      copy that is not purged lists.
--   queue_deleted_brand_ad_copy()      a row deleted by hand still has its files queued.
--   sync_request_log                   one-time request ids of the X-Sync ads route (409 replayed).
--   storage_cleanup_queue              its bucket CHECK also takes brand-ads (STORAGE_CLEANUP_BUCKETS).
--   release_booked_files(integer)      0021's release step, plus: a deleted post SokoSauti approved is
--                                      settled once the brand's copy is ready or purged (AD-SPEC 4.5).
--
-- Needs 0021_booked_posts (post_bookings) and 0016 (storage_cleanup_queue); not 0020 or 0022.
--
-- Deploy order (AD-SPEC D4): SokoSauti's 0031 is applied; then the creators build that reads these
-- objects is published. It works without them: the ads route answers 404 not_ready (SokoSauti waits
-- 15 minutes and counts no attempt), the cron steps, the moderation and brand.deleted purges and the
-- in-use check find nothing and skip. Then apply 0021 (if it is not applied yet) and this file. Then
-- SokoSauti's licence v1 and its AD_MANAGER_LIVE_SINCE build; until those, SokoSauti never asks for a
-- copy, so the table stays empty.
--
-- Apply by hand (never drizzle-kit migrate), as one transaction: psql -v ON_ERROR_STOP=1 -1 -f
-- 0023_brand_ad_copies.sql (or the SQL editor). Record it in drizzle.__drizzle_migrations with
-- created_at = 1792417082287 (its "when" in meta/_journal.json) and hash = the sha256 of this file as
-- committed (sha256sum drizzle/migrations/0023_brand_ad_copies.sql), only after it printed COMMIT. It
-- takes brief locks on profiles (the new foreign key) and storage_cleanup_queue (its CHECK);
-- lock_timeout is 3 s, and a timeout changes nothing: run it again. Safe to re-run.
-- scripts/verify-0023/run.sh applies it twice on a local PostgreSQL built from the repo's migrations
-- up to 0019 and 0021 (production's columns) and checks every function, trigger, grant and the bucket.
--
-- Manual verification (as postgres; rolled back):
--   BEGIN;
--   SELECT public, file_size_limit FROM storage.buckets WHERE id = 'brand-ads';            -- f, 524288000
--   SELECT has_table_privilege('authenticated', 'public.brand_ad_copies', 'SELECT');        -- f
--   SELECT has_function_privilege('authenticated',
--            'public.purge_brand_ad_copy(uuid, text, text, boolean, uuid)', 'EXECUTE');     -- f
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
--      AND (qual LIKE '%brand-ads%' OR with_check LIKE '%brand-ads%');                       -- 0
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conname = 'storage_cleanup_queue_bucket_id_check';            -- ... 'creator-media', 'brand-ads'
--   ROLLBACK;
--
-- Rollback (only while no brand saved a copy: it deletes the record of every copy, and the bucket's
-- files stay until removed through the Storage API):
--   DROP TABLE IF EXISTS public.brand_ad_copies, public.sync_request_log;
--   DROP FUNCTION IF EXISTS public.start_brand_ad_copy(uuid, text, uuid, uuid, uuid, uuid, text, jsonb, text[]),
--     public.finish_brand_ad_copy(uuid, jsonb), public.fail_brand_ad_copy(uuid, text),
--     public.purge_brand_ad_copy(uuid, text, text, boolean, uuid), public.brand_ad_paths_in_use(text[]),
--     public.queue_deleted_brand_ad_copy(), public.stamp_brand_ad_creator_deleted();
--   then re-apply 0021's release_booked_files, and the bucket CHECK of 0016 once no brand-ads row is queued.

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.post_bookings') IS NULL OR to_regclass('public.storage_cleanup_queue') IS NULL THEN
    RAISE EXCEPTION '0023 needs 0016 and 0021_booked_posts: apply them first';
  END IF;
END $$;

-- 1. The private bucket. ----------------------------------------------------------------------------
-- No storage.objects policy names brand-ads: every policy on the table is scoped to creator-media, so
-- signed-in users and visitors can neither list, read, write nor delete here; the service role can.
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('brand-ads', 'brand-ads', false, 524288000)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit;

-- 2. The copies. ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.brand_ad_copies (
  asset_id uuid PRIMARY KEY,                                   -- SokoSauti ad_assets.id
  sokosauti_brand_user_id text NOT NULL CHECK (sokosauti_brand_user_id ~ '^[A-Za-z0-9_-]{1,200}$'),
      -- SokoSauti profiles.id, the same value as post_bookings.brand_user_id; the copy's folder
  creator_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,   -- NULL once the account is deleted
  creator_deleted_at timestamptz,                              -- O2: purged 30 days after at the latest
  booking_id uuid NOT NULL,                                    -- SokoSauti influencer_bookings.id
  deliverable_id uuid NOT NULL,                                -- SokoSauti influencer_deliverables.id
  source_post_id uuid,                                         -- posts.id; no FK, the copy outlives the post
  media_kind text NOT NULL CHECK (media_kind IN ('image', 'carousel', 'video')),
  files jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(files) = 'array'),
      -- the plan: [{role: cover|media|trailer|slide, index, path (in brand-ads), source (in creator-media)}]
  source_paths text[] NOT NULL CHECK (cardinality(source_paths) BETWEEN 1 AND 16),
  status text NOT NULL DEFAULT 'copying' CHECK (status IN ('copying', 'ready', 'failed', 'purged')),
  copy_attempts integer NOT NULL DEFAULT 0,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  hold_until timestamptz,                                      -- no purge but a moderator's until then
  purged_reason text CHECK (purged_reason IS NULL OR purged_reason IN
    ('brand_deleted', 'brand_account_deleted', 'refunded', 'expired', 'moderation', 'child_safety',
     'creator_suspended', 'creator_deleted', 'unknown_to_sokosauti', 'admin')),
  purged_at timestamptz,
  -- The asset.blocked outbox to SokoSauti (a moderator's removal or a suspension here).
  notice_reason text CHECK (notice_reason IS NULL OR notice_reason IN ('moderation', 'child_safety', 'creator_suspended')),
  notice_report_id uuid,
  notice_sent_at timestamptz,
  notice_attempts integer NOT NULL DEFAULT 0,
  known_checked_at timestamptz,                                -- last assets.known answer about it
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (creator_id IS NOT NULL OR creator_deleted_at IS NOT NULL),
  CHECK (status <> 'purged' OR (purged_at IS NOT NULL AND purged_reason IS NOT NULL))
);
-- One live copy per delivery; a purged one stays beside a later copy as history.
CREATE UNIQUE INDEX IF NOT EXISTS brand_ad_copies_deliverable_key ON public.brand_ad_copies (deliverable_id)
  WHERE status <> 'purged';
CREATE INDEX IF NOT EXISTS brand_ad_copies_creator_idx ON public.brand_ad_copies (creator_id);
CREATE INDEX IF NOT EXISTS brand_ad_copies_post_idx ON public.brand_ad_copies (source_post_id) WHERE status <> 'purged';
CREATE INDEX IF NOT EXISTS brand_ad_copies_brand_idx ON public.brand_ad_copies (sokosauti_brand_user_id);
CREATE INDEX IF NOT EXISTS brand_ad_copies_copying_idx ON public.brand_ad_copies (updated_at) WHERE status = 'copying';
CREATE INDEX IF NOT EXISTS brand_ad_copies_notice_idx ON public.brand_ad_copies (purged_at)
  WHERE notice_reason IS NOT NULL AND notice_sent_at IS NULL;
CREATE INDEX IF NOT EXISTS brand_ad_copies_known_idx ON public.brand_ad_copies (known_checked_at NULLS FIRST)
  WHERE status <> 'purged';
CREATE INDEX IF NOT EXISTS brand_ad_copies_deleted_creator_idx ON public.brand_ad_copies (creator_deleted_at)
  WHERE creator_deleted_at IS NOT NULL AND status <> 'purged';
ALTER TABLE public.brand_ad_copies ENABLE ROW LEVEL SECURITY;          -- deliberately no policies
REVOKE ALL ON public.brand_ad_copies FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.brand_ad_copies TO service_role;

-- O2: the account's deletion (delete_creator_account_data, or the auth user's cascade) sets
-- creator_id to NULL through the foreign key; the time it happened is stamped here.
CREATE OR REPLACE FUNCTION public.stamp_brand_ad_creator_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.creator_id IS NULL AND OLD.creator_id IS NOT NULL THEN
    NEW.creator_deleted_at := COALESCE(NEW.creator_deleted_at, now());
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.stamp_brand_ad_creator_deleted() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.stamp_brand_ad_creator_deleted() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS stamp_brand_ad_creator_deleted ON public.brand_ad_copies;
CREATE TRIGGER stamp_brand_ad_creator_deleted BEFORE UPDATE OF creator_id ON public.brand_ad_copies
  FOR EACH ROW EXECUTE FUNCTION public.stamp_brand_ad_creator_deleted();

-- 3. The cleanup queue may also empty brand-ads. Keep in step with STORAGE_CLEANUP_BUCKETS
--    (src/lib/storage-cleanup.server.ts). queue_account_storage (0016) keeps queuing creator-media
--    only: brand-ads holds no account's own files.
ALTER TABLE public.storage_cleanup_queue
  DROP CONSTRAINT IF EXISTS storage_cleanup_queue_bucket_id_check,
  ADD CONSTRAINT storage_cleanup_queue_bucket_id_check CHECK (bucket_id IN ('creator-media', 'brand-ads'));

-- 4. Making a copy (asset.save). ------------------------------------------------------------------
-- p_files: the plan the server built from post_bookings.files_by_role (or a legacy delivery's
-- paths), each destination under <brand>/<asset>/. Answers {status, files, media_kind} with status
-- copying (go on and copy), ready (nothing to do), purged (with its reason: never brought back) or
-- conflict (another live copy holds this delivery, or this asset id is another delivery's).
CREATE OR REPLACE FUNCTION public.start_brand_ad_copy(
  p_asset uuid,
  p_brand text,
  p_creator uuid,
  p_booking uuid,
  p_deliverable uuid,
  p_post uuid,
  p_media_kind text,
  p_files jsonb,
  p_sources text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
  v_prefix text := p_brand || '/' || p_asset::text || '/';
BEGIN
  IF p_asset IS NULL OR p_creator IS NULL OR p_booking IS NULL OR p_deliverable IS NULL
     OR jsonb_typeof(p_files) IS DISTINCT FROM 'array' OR jsonb_array_length(p_files) = 0
     OR p_media_kind IS NULL OR p_media_kind NOT IN ('image', 'carousel', 'video') THEN
    RAISE EXCEPTION 'invalid_copy_plan' USING ERRCODE = '22023';
  END IF;
  -- Every destination is in the copy's own folder.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_files) f
              WHERE f->>'role' IS NULL OR f->>'role' NOT IN ('cover', 'media', 'trailer', 'slide')
                 OR left(COALESCE(f->>'path', ''), length(v_prefix)) <> v_prefix
                 OR (f->>'path') LIKE '%..%' OR f->>'source' IS NULL) THEN
    RAISE EXCEPTION 'invalid_copy_plan' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF FOUND THEN
    IF c.deliverable_id <> p_deliverable OR c.sokosauti_brand_user_id <> p_brand THEN
      RETURN jsonb_build_object('status', 'conflict');
    END IF;
    IF c.status = 'ready' THEN
      RETURN jsonb_build_object('status', 'ready', 'files', c.files, 'media_kind', c.media_kind);
    END IF;
    IF c.status = 'purged' THEN
      RETURN jsonb_build_object('status', 'purged', 'reason', c.purged_reason);
    END IF;
    -- Copying or failed: the new plan replaces the old one; its stale destinations are queued (an
    -- hour on: a copy of them may still land, LATE_COPY below).
    INSERT INTO public.storage_cleanup_queue (bucket_id, path, next_attempt_at)
      SELECT 'brand-ads', o->>'path', now() + interval '1 hour' FROM jsonb_array_elements(c.files) o
       WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_files) n WHERE n->>'path' = o->>'path')
    ON CONFLICT (bucket_id, path) DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at
      WHERE storage_cleanup_queue.next_attempt_at < EXCLUDED.next_attempt_at;
    UPDATE public.brand_ad_copies
       SET status = 'copying', files = p_files, source_paths = p_sources, media_kind = p_media_kind,
           source_post_id = COALESCE(p_post, source_post_id), copy_attempts = copy_attempts + 1,
           last_error = NULL, updated_at = now()
     WHERE asset_id = p_asset;
    RETURN jsonb_build_object('status', 'copying', 'files', p_files, 'media_kind', p_media_kind);
  END IF;

  BEGIN
    INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id, booking_id,
                                        deliverable_id, source_post_id, media_kind, files, source_paths,
                                        copy_attempts)
    VALUES (p_asset, p_brand, p_creator, p_booking, p_deliverable, p_post, p_media_kind, p_files,
            p_sources, 1);
  EXCEPTION WHEN unique_violation THEN
    -- Another live copy of this delivery (or the same asset id, made at the same moment).
    SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset;
    IF FOUND AND c.deliverable_id = p_deliverable AND c.sokosauti_brand_user_id = p_brand THEN
      RETURN jsonb_build_object('status', c.status, 'files', c.files, 'media_kind', c.media_kind);
    END IF;
    RETURN jsonb_build_object('status', 'conflict');
  END;
  RETURN jsonb_build_object('status', 'copying', 'files', p_files, 'media_kind', p_media_kind);
END;
$$;
ALTER FUNCTION public.start_brand_ad_copy(uuid, text, uuid, uuid, uuid, uuid, text, jsonb, text[]) OWNER TO postgres;

-- The plan p_files is copied. Only that plan becomes ready (a newer plan of a concurrent asset.save
-- is left to finish itself); a copy purged meanwhile gets the files that landed after it queued.
CREATE OR REPLACE FUNCTION public.finish_brand_ad_copy(p_asset uuid, p_files jsonb)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'absent';
  END IF;
  IF c.status = 'copying' AND c.files = p_files THEN
    UPDATE public.brand_ad_copies SET status = 'ready', last_error = NULL, updated_at = now()
     WHERE asset_id = p_asset;
    RETURN 'ready';
  END IF;
  IF c.status = 'purged' AND jsonb_typeof(p_files) = 'array' THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, path)
      SELECT 'brand-ads', f->>'path' FROM jsonb_array_elements(p_files) f
       WHERE left(COALESCE(f->>'path', ''), length(c.sokosauti_brand_user_id || '/' || p_asset::text || '/'))
             = c.sokosauti_brand_user_id || '/' || p_asset::text || '/'
    ON CONFLICT (bucket_id, path) DO NOTHING;
  END IF;
  RETURN c.status;
END;
$$;
ALTER FUNCTION public.finish_brand_ad_copy(uuid, jsonb) OWNER TO postgres;

-- A source file is gone (asset.save answers files_gone): nothing is kept, what was copied is queued.
CREATE OR REPLACE FUNCTION public.fail_brand_ad_copy(p_asset uuid, p_error text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'absent';
  END IF;
  IF c.status <> 'copying' THEN
    RETURN c.status;
  END IF;
  -- An hour on (LATE_COPY): an earlier asset.save's copy of these may still land.
  INSERT INTO public.storage_cleanup_queue (bucket_id, path, next_attempt_at)
    SELECT 'brand-ads', f->>'path', now() + interval '1 hour' FROM jsonb_array_elements(c.files) f WHERE f ? 'path'
  ON CONFLICT (bucket_id, path) DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at
    WHERE storage_cleanup_queue.next_attempt_at < EXCLUDED.next_attempt_at;
  UPDATE public.brand_ad_copies
     SET status = 'failed', files = '[]'::jsonb, last_error = left(COALESCE(p_error, 'failed'), 300),
         updated_at = now()
   WHERE asset_id = p_asset;
  RETURN 'failed';
END;
$$;
ALTER FUNCTION public.fail_brand_ad_copy(uuid, text) OWNER TO postgres;

-- 5. Purging a copy: queue its files, keep the row as history. Safe to repeat (a purged row answers
--    no paths). A report hold refuses every purge but a moderator's. p_notice puts the purge on the
--    asset.blocked outbox (with the report it came from).
--    LATE_COPY: asset.save and the cron stop waiting for a slow storage.copy, which goes on and lands
--    later. A copy purged while still copying has its files queued an hour on, so the cleanup worker
--    removes what lands after the purge; the caller's removal now (removeNow) takes what is there
--    and leaves those rows queued.
CREATE OR REPLACE FUNCTION public.purge_brand_ad_copy(
  p_asset uuid,
  p_reason text,
  p_notice text DEFAULT NULL,
  p_moderator boolean DEFAULT false,
  p_report uuid DEFAULT NULL
)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.brand_ad_copies%ROWTYPE;
  paths text[];
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('brand_deleted', 'brand_account_deleted', 'refunded', 'expired',
       'moderation', 'child_safety', 'creator_suspended', 'creator_deleted', 'unknown_to_sokosauti', 'admin')
     OR (p_notice IS NOT NULL AND p_notice NOT IN ('moderation', 'child_safety', 'creator_suspended')) THEN
    RAISE EXCEPTION 'bad_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.brand_ad_copies WHERE asset_id = p_asset FOR UPDATE;
  IF NOT FOUND OR c.status = 'purged' THEN
    RETURN ARRAY[]::text[];
  END IF;
  IF c.hold_until > now() AND NOT COALESCE(p_moderator, false) THEN
    RAISE EXCEPTION 'held_for_report' USING ERRCODE = '55006';
  END IF;
  paths := ARRAY(SELECT DISTINCT f->>'path' FROM jsonb_array_elements(c.files) f WHERE f ? 'path');
  IF c.status = 'copying' THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, path, next_attempt_at)
      SELECT 'brand-ads', p, now() + interval '1 hour' FROM unnest(paths) p
    ON CONFLICT (bucket_id, path) DO UPDATE SET next_attempt_at = EXCLUDED.next_attempt_at
      WHERE storage_cleanup_queue.next_attempt_at < EXCLUDED.next_attempt_at;
  ELSE
    INSERT INTO public.storage_cleanup_queue (bucket_id, path)
      SELECT 'brand-ads', p FROM unnest(paths) p
    ON CONFLICT (bucket_id, path) DO NOTHING;
  END IF;
  UPDATE public.brand_ad_copies
     SET status = 'purged', files = '[]'::jsonb, purged_reason = p_reason, purged_at = now(),
         notice_reason = COALESCE(p_notice, notice_reason),
         notice_report_id = CASE WHEN p_notice IS NOT NULL THEN p_report ELSE notice_report_id END,
         hold_until = NULL, updated_at = now()
   WHERE asset_id = p_asset;
  RETURN paths;
END;
$$;
ALTER FUNCTION public.purge_brand_ad_copy(uuid, text, text, boolean, uuid) OWNER TO postgres;

-- The cleanup worker's in-use check for brand-ads, one call per batch: the queued paths a copy that
-- is not purged still lists (a re-planned copy, or a purge that crossed a new copy).
CREATE OR REPLACE FUNCTION public.brand_ad_paths_in_use(p_names text[])
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(array_agg(DISTINCT n ORDER BY n), '{}'::text[])
    FROM unnest(COALESCE(p_names, '{}'::text[])) n
   WHERE EXISTS (SELECT 1 FROM public.brand_ad_copies c, jsonb_array_elements(c.files) f
                  WHERE c.status <> 'purged' AND c.sokosauti_brand_user_id = split_part(n, '/', 1)
                    AND f->>'path' = n);
$$;
ALTER FUNCTION public.brand_ad_paths_in_use(text[]) OWNER TO postgres;

-- A row deleted by hand (support) still has its files queued. The account's deletion never deletes
-- one (creator_id is SET NULL, O2).
CREATE OR REPLACE FUNCTION public.queue_deleted_brand_ad_copy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.storage_cleanup_queue (bucket_id, path)
    SELECT 'brand-ads', f->>'path' FROM jsonb_array_elements(OLD.files) f WHERE f ? 'path'
  ON CONFLICT (bucket_id, path) DO NOTHING;
  RETURN OLD;
END;
$$;
ALTER FUNCTION public.queue_deleted_brand_ad_copy() OWNER TO postgres;
DROP TRIGGER IF EXISTS queue_deleted_brand_ad_copy_trg ON public.brand_ad_copies;
CREATE TRIGGER queue_deleted_brand_ad_copy_trg AFTER DELETE ON public.brand_ad_copies
  FOR EACH ROW EXECUTE FUNCTION public.queue_deleted_brand_ad_copy();

-- 6. One-time request ids for the X-Sync ads route (AD-SPEC 4.1 rule 2). Rows older than a day are
--    deleted by the storage-cleanup cron.
CREATE TABLE IF NOT EXISTS public.sync_request_log (
  request_id uuid PRIMARY KEY,
  route text NOT NULL CHECK (char_length(route) <= 80),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_request_log_received_idx ON public.sync_request_log (received_at);
ALTER TABLE public.sync_request_log ENABLE ROW LEVEL SECURITY;         -- deliberately no policies
REVOKE ALL ON public.sync_request_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.sync_request_log TO service_role;

-- 7. 0021's release step, with the brand's copy: a deleted post SokoSauti approved is settled once
--    its copy is ready (the brand has it) or purged (the brand let it go). Until the brand saves it
--    (D2: saving is the brand's explicit action), its files stay frozen as before.
CREATE OR REPLACE FUNCTION public.release_booked_files(p_limit integer DEFAULT 50)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  FOR r IN
    SELECT b.post_id, b.files FROM public.post_bookings b
     WHERE b.removed_at IS NOT NULL AND b.files_released_at IS NULL
       AND COALESCE(b.removed_reason, 'unknown') NOT IN ('moderation', 'child_safety')
       AND b.notice_sent_at IS NOT NULL
       AND (b.review_status IN ('none', 'withdrawn', 'replaced')
            OR b.booking_state IN ('refunded', 'cancelled')
            OR (b.paid_at < now() - interval '30 days' AND b.review_status NOT IN ('approved', 'launched'))
            OR (b.review_status IN ('approved', 'launched')
                AND EXISTS (SELECT 1 FROM public.brand_ad_copies c
                             WHERE c.source_post_id = b.post_id AND c.status IN ('ready', 'purged'))
                AND NOT EXISTS (SELECT 1 FROM public.brand_ad_copies c
                                 WHERE c.source_post_id = b.post_id AND c.status = 'copying')))
     ORDER BY b.removed_at
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 500))
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.post_bookings SET files_released_at = now(), updated_at = now() WHERE post_id = r.post_id;
    INSERT INTO public.storage_cleanup_queue (bucket_id, path)
      SELECT 'creator-media', f FROM unnest(r.files) f
    ON CONFLICT (bucket_id, path) DO NOTHING;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;
ALTER FUNCTION public.release_booked_files(integer) OWNER TO postgres;

-- 8. Who runs what. ---------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.start_brand_ad_copy(uuid, text, uuid, uuid, uuid, uuid, text, jsonb, text[]),
  public.finish_brand_ad_copy(uuid, jsonb), public.fail_brand_ad_copy(uuid, text),
  public.purge_brand_ad_copy(uuid, text, text, boolean, uuid), public.brand_ad_paths_in_use(text[]),
  public.queue_deleted_brand_ad_copy(), public.release_booked_files(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_brand_ad_copy(uuid, text, uuid, uuid, uuid, uuid, text, jsonb, text[]),
  public.finish_brand_ad_copy(uuid, jsonb), public.fail_brand_ad_copy(uuid, text),
  public.purge_brand_ad_copy(uuid, text, text, boolean, uuid), public.brand_ad_paths_in_use(text[]),
  public.release_booked_files(integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
