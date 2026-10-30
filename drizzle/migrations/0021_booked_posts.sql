-- 0021: booked posts, the server-verified "@brand × @creator · Paid partnership" label
-- (AD-SPEC phase 1b: design:trust's 0021 with the amendments of AD-SPEC 3.3).
--
-- A post a brand booked and paid for on SokoSauti gets a row in post_bookings. Only the server
-- writes it, with the service role, after SokoSauti's relay confirmed the booking
-- (deliverable.check): createPost's booked path (create_booked_post: the post and its row in one
-- transaction) or the first delivery of a post made without one (bind_booked_post, from
-- publishDeliverable and the Collabs reconcile). Creators have no grant on the table, so they can
-- neither forge nor read it; fans see only what the read paths derive from it. posts.collab_brand
-- stays the creator's own text and can only ever show "Brand deal" (src/lib/paidLabel.ts).
--
--   post_bookings                      one row per booked post. No foreign key on post_id: the row
--                                      outlives the post (removed_at), so the withdraw outbox and the
--                                      file release still know it. creator_id cascades with the
--                                      profile, so account deletion (0016) needs no new line.
--   create_booked_post(...)            service_role only. Locks the booking, answers a retry as a
--                                      duplicate, refuses a full format (type_full), inserts the post
--                                      and binds it.
--   bind_booked_post(...)              service_role only. Binds a post that exists: the caller's own,
--                                      of the booked format (Reel → reel, Video → video, Photo → photo
--                                      or post), every file in the creator's own folder (foreign_media).
--                                      Sets posts.collab_brand to SokoSauti's name for the brand.
--   guard_booked_post_edit             BEFORE UPDATE on posts: while the booking is open or paid, a
--                                      signed-in request can't change what the brand received (type,
--                                      title, caption, cover, slides, brand). The one media change let
--                                      through is the creator's own normaliser swap
--                                      (<uid>/<digits>-norm.mp4, VideoNormalizerWorker), which is added
--                                      to files and files_by_role: once (video_normalized never goes
--                                      back to false), on a video or reel, and not once SokoSauti
--                                      approved it. Views, watch counters, category, industry and
--                                      location stay writable.
--   guard_booked_post_delete           BEFORE DELETE on posts: a signed-in request can't delete a live
--                                      booked post (deletePost does it with the service role, after
--                                      recording why, so the withdraw reaches SokoSauti). Every delete
--                                      stamps removed_at.
--   is_booked_media(text)              the restrictive storage policies below: a creator can't
--                                      overwrite or delete a booked post's files while it is up, nor
--                                      after it is deleted until the delivery is settled
--                                      (files_released_at). A moderator's removal never freezes files:
--                                      the takedown copies evidence and takes them down itself.
--   frozen_booked_media(text[])        service_role only: the queued paths the storage cleanup worker
--                                      must keep (src/lib/storage-cleanup.server.ts).
--   release_booked_files(integer)      service_role only: settled deleted posts get files_released_at
--                                      and their files queued in storage_cleanup_queue (AD-SPEC 4.5,
--                                      step 3). Approved posts stay frozen until phase 2 copies them.
--
-- Deploy order (AD-SPEC D4): the creators build that reads these objects is published first; it works
-- without them (no table or function: no verified label, booked posts are created and deleted as
-- before, nothing is frozen). Then apply this file. SokoSauti's 0030 (production since 30 Oct 2026) is
-- all the relay needs.
--
-- Apply by hand (never drizzle-kit migrate), as one transaction: psql -v ON_ERROR_STOP=1 -1 -f
-- 0021_booked_posts.sql (or the SQL editor). Record it in drizzle.__drizzle_migrations with
-- created_at = 1792417080287 (its "when" in meta/_journal.json) and hash = the sha256 of this file as
-- committed, only after it printed COMMIT. It needs neither 0020 (location is copied only where the
-- column exists) nor pg_cron. It takes a brief lock on posts (two triggers) and on storage.objects
-- (two policies); lock_timeout is 3 s, and a timeout changes nothing: run it again. Safe to re-run.
-- scripts/verify-0021/run.sh applies it twice on a local PostgreSQL built from the repo's migrations
-- up to 0019 (production's columns) and checks every function, trigger, policy and grant.
--
-- Manual verification (as postgres; rolled back):
--   BEGIN;
--   SELECT to_regclass('public.post_bookings') IS NOT NULL;                                -- t
--   SELECT has_table_privilege('authenticated', 'public.post_bookings', 'SELECT');         -- f
--   SELECT has_function_privilege('authenticated',
--            'public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz)',
--            'EXECUTE');                                                                   -- f
--   SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.posts'::regclass
--      AND tgname IN ('guard_booked_post_edit', 'guard_booked_post_delete');               -- 2
--   SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
--      AND policyname IN ('booked_media_no_update', 'booked_media_no_delete');             -- 2
--   ROLLBACK;
--
-- Rollback (deletes the proof of every verified label; the live build keeps working without it):
--   DROP POLICY IF EXISTS booked_media_no_update ON storage.objects;
--   DROP POLICY IF EXISTS booked_media_no_delete ON storage.objects;
--   DROP TRIGGER IF EXISTS guard_booked_post_edit ON public.posts;
--   DROP TRIGGER IF EXISTS guard_booked_post_delete ON public.posts;
--   DROP FUNCTION IF EXISTS public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz),
--     public.bind_booked_post(uuid, uuid, uuid, text, text, integer, text, text, text, text, timestamptz),
--     public.guard_booked_post_edit(), public.guard_booked_post_delete(), public.is_booked_media(text),
--     public.frozen_booked_media(text[]), public.release_booked_files(integer);
--   DROP TABLE IF EXISTS public.post_bookings;
--   NOTIFY pgrst, 'reload schema';

SET LOCAL lock_timeout = '3s';

-- 1. The proof table. -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.post_bookings (
  post_id uuid PRIMARY KEY,                                    -- posts.id; no FK, outlives the post
  creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL,                                    -- SokoSauti influencer_bookings.id
  campaign_code text NOT NULL CHECK (campaign_code ~ '^SS-[0-9A-F]{8}$'),
  -- Who booked, as SokoSauti's relay answered (deliverable.check, bookings.list): never the creator's.
  brand_name text CHECK (brand_name IS NULL OR char_length(brand_name) BETWEEN 1 AND 80),
  brand_user_id text CHECK (brand_user_id IS NULL OR char_length(brand_user_id) BETWEEN 1 AND 200),
      -- SokoSauti profiles.id, the same value as brand_identities.sokosauti_brand_user_id
  brand_username text CHECK (brand_username IS NULL OR brand_username ~ '^[a-z0-9_]{3,30}$'),
  brand_logo_url text CHECK (brand_logo_url IS NULL OR (brand_logo_url ~ '^https://' AND char_length(brand_logo_url) <= 1000)),
  content_type text NOT NULL CHECK (content_type IN ('photo', 'reel', 'video', 'post')),
  files text[] NOT NULL CHECK (cardinality(files) BETWEEN 1 AND 16),   -- every creator-media path
  files_by_role jsonb NOT NULL CHECK (jsonb_typeof(files_by_role) = 'object'),
      -- {"cover": path, "media": path|null, "trailer": path|null, "slides": [path, ...]}
  ends_at timestamptz,                                         -- the campaign's end, from the check
  booking_state text NOT NULL DEFAULT 'open' CHECK (booking_state IN ('open', 'paid', 'refunded', 'cancelled')),
  paid_at timestamptz,                                         -- when booking_state became 'paid'
  delivery_status text NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'delivered', 'unsent', 'replaced', 'withdrawn')),
  deliverable_id uuid UNIQUE,                                  -- SokoSauti influencer_deliverables.id
  delivered_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  review_status text NOT NULL DEFAULT 'none'
    CHECK (review_status IN ('none', 'pending_review', 'revision_requested', 'approved', 'launched', 'replaced', 'withdrawn')),
  reviewed_at timestamptz,
  verified_at timestamptz NOT NULL DEFAULT now(),              -- when SokoSauti confirmed the booking
  live_media_changed_at timestamptz,
  removed_at timestamptz,
  -- child_safety: a moderator's removal on a child-safety report (the withdraw says so).
  removed_reason text CHECK (removed_reason IS NULL OR removed_reason IN ('creator', 'moderation', 'child_safety', 'unknown')),
  notice_sent_at timestamptz,                                  -- the withdraw reached SokoSauti
  notice_attempts integer NOT NULL DEFAULT 0,
  files_released_at timestamptz,                               -- the delivered files are no longer needed
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS post_bookings_booking_idx ON public.post_bookings (booking_id, content_type);
CREATE INDEX IF NOT EXISTS post_bookings_creator_idx ON public.post_bookings (creator_id);
CREATE INDEX IF NOT EXISTS post_bookings_brand_idx ON public.post_bookings (brand_user_id);
CREATE INDEX IF NOT EXISTS post_bookings_files_gin ON public.post_bookings USING gin (files);
-- The withdraw outbox: removed posts SokoSauti hasn't confirmed yet.
CREATE INDEX IF NOT EXISTS post_bookings_notice_idx ON public.post_bookings (removed_at)
  WHERE removed_at IS NOT NULL AND notice_sent_at IS NULL;
-- The release step: removed posts whose files are still frozen.
CREATE INDEX IF NOT EXISTS post_bookings_release_idx ON public.post_bookings (removed_at)
  WHERE removed_at IS NOT NULL AND files_released_at IS NULL;
ALTER TABLE public.post_bookings ENABLE ROW LEVEL SECURITY;    -- deliberately no policies
REVOKE ALL ON public.post_bookings FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.post_bookings TO service_role;

-- 2. Binding a post to its booking. ---------------------------------------------------------------
-- p_slots_left: the format's free slots SokoSauti counted (booked - active + sent back); this
-- booking's posts not yet confirmed there (pending, unsent) take from it. NULL skips the count (the
-- reconcile of a post SokoSauti already holds). p_ends_at: the campaign's end from the check.
CREATE OR REPLACE FUNCTION public.bind_booked_post(
  p_post_id uuid,
  p_creator_id uuid,
  p_booking_id uuid,
  p_campaign_code text,
  p_content_type text,
  p_slots_left integer,
  p_brand_name text DEFAULT NULL,
  p_brand_user_id text DEFAULT NULL,
  p_brand_username text DEFAULT NULL,
  p_brand_logo_url text DEFAULT NULL,
  p_ends_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.post_bookings%ROWTYPE;
  v_creator uuid;
  v_type text;
  v_cover text;
  v_media text;
  v_trailer text;
  v_slides text[];
  v_prefix text := p_creator_id::text || '/';
  v_taken integer;
  v_brand text;
BEGIN
  IF p_post_id IS NULL OR p_creator_id IS NULL OR p_booking_id IS NULL THEN
    RAISE EXCEPTION 'post_creator_and_booking_required' USING ERRCODE = '22023';
  END IF;
  IF p_content_type IS NULL OR p_content_type NOT IN ('photo', 'reel', 'video', 'post') THEN
    RAISE EXCEPTION 'invalid_content_type' USING ERRCODE = '22023';
  END IF;
  IF p_campaign_code IS DISTINCT FROM 'SS-' || upper(left(p_booking_id::text, 8)) THEN
    RAISE EXCEPTION 'invalid_campaign_code' USING ERRCODE = '22023';
  END IF;

  -- One booking at a time: the slot count below sees every post bound before it.
  PERFORM pg_advisory_xact_lock(hashtextextended('post_bookings:' || p_booking_id::text, 0));

  SELECT * INTO v_row FROM public.post_bookings b WHERE b.post_id = p_post_id;
  IF FOUND THEN
    IF v_row.creator_id = p_creator_id AND v_row.booking_id = p_booking_id THEN
      RETURN jsonb_build_object('post_id', p_post_id, 'duplicate', true);
    END IF;
    RAISE EXCEPTION 'post_already_booked' USING ERRCODE = '23505';
  END IF;

  SELECT p.creator_id, p.type, p.cover_url, p.media_url, p.trailer_url, COALESCE(p.slides, '{}'::text[])
    INTO v_creator, v_type, v_cover, v_media, v_trailer, v_slides
    FROM public.posts p WHERE p.id = p_post_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'post_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_creator IS DISTINCT FROM p_creator_id THEN
    RAISE EXCEPTION 'post_not_yours' USING ERRCODE = '42501';
  END IF;
  IF NOT ((v_type = 'Reel' AND p_content_type = 'reel')
       OR (v_type = 'Video' AND p_content_type = 'video')
       OR (v_type = 'Photo' AND p_content_type IN ('photo', 'post'))) THEN
    RAISE EXCEPTION 'content_type_mismatch' USING ERRCODE = '22023';
  END IF;

  IF p_slots_left IS NOT NULL THEN
    SELECT count(*) INTO v_taken FROM public.post_bookings b
     WHERE b.booking_id = p_booking_id AND b.content_type = p_content_type
       AND b.delivery_status IN ('pending', 'unsent') AND b.removed_at IS NULL
       AND b.booking_state = 'open';
    IF v_taken >= p_slots_left THEN
      RAISE EXCEPTION 'type_full' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- The files the brand receives are the creator's own. A trailer a community helper normalised
  -- (another folder, a copy of the media) is not one of them and is left out.
  IF v_trailer IS NOT NULL AND v_trailer IS DISTINCT FROM v_media
     AND left(v_trailer, length(v_prefix)) <> v_prefix THEN
    v_trailer := NULL;
  END IF;
  IF left(COALESCE(v_cover, ''), length(v_prefix)) <> v_prefix
     OR (v_media IS NOT NULL AND left(v_media, length(v_prefix)) <> v_prefix)
     OR EXISTS (SELECT 1 FROM unnest(v_slides) s WHERE left(COALESCE(s, ''), length(v_prefix)) <> v_prefix) THEN
    RAISE EXCEPTION 'foreign_media' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.post_bookings (
    post_id, creator_id, booking_id, campaign_code, brand_name, brand_user_id, brand_username,
    brand_logo_url, content_type, files, files_by_role, ends_at)
  VALUES (
    p_post_id, p_creator_id, p_booking_id, p_campaign_code,
    NULLIF(left(btrim(COALESCE(p_brand_name, '')), 80), ''),
    NULLIF(left(btrim(COALESCE(p_brand_user_id, '')), 200), ''),
    CASE WHEN lower(p_brand_username) ~ '^[a-z0-9_]{3,30}$' THEN lower(p_brand_username) END,
    CASE WHEN p_brand_logo_url ~ '^https://' AND char_length(p_brand_logo_url) <= 1000 THEN p_brand_logo_url END,
    p_content_type,
    ARRAY(SELECT DISTINCT f FROM unnest(ARRAY[v_cover, v_media, v_trailer] || v_slides) f
           WHERE f IS NOT NULL AND f <> '' ORDER BY f),
    jsonb_build_object('cover', v_cover, 'media', v_media, 'trailer', v_trailer, 'slides', to_jsonb(v_slides)),
    p_ends_at);

  -- Search reads collab_brand: SokoSauti's name for the brand, never the creator's text.
  v_brand := NULLIF(left(COALESCE(NULLIF(btrim(COALESCE(p_brand_name, '')), ''), lower(p_brand_username)), 80), '');
  UPDATE public.posts SET collab_brand = v_brand
   WHERE id = p_post_id AND collab_brand IS DISTINCT FROM v_brand;

  RETURN jsonb_build_object('post_id', p_post_id, 'duplicate', false);
END;
$$;
ALTER FUNCTION public.bind_booked_post(uuid, uuid, uuid, text, text, integer, text, text, text, text, timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.bind_booked_post(uuid, uuid, uuid, text, text, integer, text, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bind_booked_post(uuid, uuid, uuid, text, text, integer, text, text, text, text, timestamptz)
  TO service_role;

-- p_post: createPost's sanitised fields with id and creator_id (the session's user, set by the
-- server). The post and its row are made together: never a booked post without its row.
CREATE OR REPLACE FUNCTION public.create_booked_post(
  p_post jsonb,
  p_booking_id uuid,
  p_campaign_code text,
  p_content_type text,
  p_slots_left integer,
  p_brand_name text DEFAULT NULL,
  p_brand_user_id text DEFAULT NULL,
  p_brand_username text DEFAULT NULL,
  p_brand_logo_url text DEFAULT NULL,
  p_ends_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid := NULLIF(p_post ->> 'id', '')::uuid;
  v_creator uuid := NULLIF(p_post ->> 'creator_id', '')::uuid;
  v_row public.post_bookings%ROWTYPE;
  v_taken integer;
BEGIN
  IF v_id IS NULL OR v_creator IS NULL OR p_booking_id IS NULL THEN
    RAISE EXCEPTION 'post_creator_and_booking_required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('post_bookings:' || p_booking_id::text, 0));

  -- A retry after a lost answer: the post and its row are already there.
  SELECT * INTO v_row FROM public.post_bookings b WHERE b.post_id = v_id;
  IF FOUND THEN
    IF v_row.creator_id = v_creator AND v_row.booking_id = p_booking_id THEN
      RETURN jsonb_build_object('post_id', v_id, 'duplicate', true);
    END IF;
    RAISE EXCEPTION 'post_already_booked' USING ERRCODE = '23505';
  END IF;
  -- Refused before anything is written.
  IF p_slots_left IS NOT NULL THEN
    SELECT count(*) INTO v_taken FROM public.post_bookings b
     WHERE b.booking_id = p_booking_id AND b.content_type = p_content_type
       AND b.delivery_status IN ('pending', 'unsent') AND b.removed_at IS NULL
       AND b.booking_state = 'open';
    IF v_taken >= p_slots_left THEN
      RAISE EXCEPTION 'type_full' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- An id already taken is bound only when it is the caller's own post (bind_booked_post checks).
  -- The suspension trigger (0018 reject_suspended_author) still fires on creator_id.
  INSERT INTO public.posts (id, creator_id, type, title, caption, category, industry, is_hd,
                            cover_url, media_url, trailer_url, slides, collab_brand, video_normalized)
  VALUES (
    v_id, v_creator, p_post ->> 'type', p_post ->> 'title', COALESCE(p_post ->> 'caption', ''),
    NULLIF(p_post ->> 'category', ''), NULLIF(p_post ->> 'industry', ''),
    COALESCE((p_post ->> 'is_hd')::boolean, false),
    p_post ->> 'cover_url', NULLIF(p_post ->> 'media_url', ''), NULLIF(p_post ->> 'trailer_url', ''),
    CASE WHEN jsonb_typeof(p_post -> 'slides') = 'array'
         THEN ARRAY(SELECT jsonb_array_elements_text(p_post -> 'slides')) ELSE '{}'::text[] END,
    NULL,
    COALESCE((p_post ->> 'video_normalized')::boolean, false))
  ON CONFLICT (id) DO NOTHING;

  -- posts.location exists once 0020 is applied; this file does not depend on it.
  IF p_post ? 'location' AND EXISTS (
       SELECT 1 FROM pg_attribute
        WHERE attrelid = 'public.posts'::regclass AND attname = 'location' AND NOT attisdropped) THEN
    EXECUTE 'UPDATE public.posts SET location = $1 WHERE id = $2 AND creator_id = $3'
      USING NULLIF(p_post ->> 'location', ''), v_id, v_creator;
  END IF;

  RETURN public.bind_booked_post(v_id, v_creator, p_booking_id, p_campaign_code, p_content_type,
                                 p_slots_left, p_brand_name, p_brand_user_id, p_brand_username,
                                 p_brand_logo_url, p_ends_at);
END;
$$;
ALTER FUNCTION public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz)
  TO service_role;

-- 3. What the brand received can't be edited while the booking stands. ---------------------------
CREATE OR REPLACE FUNCTION public.guard_booked_post_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;              -- service role: moderation, the server
  IF NOT EXISTS (SELECT 1 FROM public.post_bookings b
                  WHERE b.post_id = OLD.id AND b.removed_at IS NULL
                    AND b.booking_state IN ('open', 'paid')) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.creator_id, NEW.type, NEW.title, NEW.caption, NEW.cover_url, NEW.slides, NEW.collab_brand)
     IS DISTINCT FROM
     (OLD.id, OLD.creator_id, OLD.type, OLD.title, OLD.caption, OLD.cover_url, OLD.slides, OLD.collab_brand) THEN
    RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
  END IF;
  -- Normalised stays normalised: setting it back to false would let the swap below run again.
  IF OLD.video_normalized IS TRUE AND NEW.video_normalized IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
  END IF;
  IF NEW.media_url IS NOT DISTINCT FROM OLD.media_url AND NEW.trailer_url IS NOT DISTINCT FROM OLD.trailer_url THEN
    RETURN NEW;
  END IF;
  -- The creator's own normaliser swap (replaceMyPostMedia): once, on a video or reel, to a file in
  -- their own folder, and never after the brand approved what it reviewed (its copy is made from
  -- files_by_role).
  IF OLD.video_normalized IS FALSE AND NEW.video_normalized IS TRUE
     AND OLD.type IN ('Video', 'Reel')
     AND NEW.media_url ~ ('^' || OLD.creator_id::text || '/[0-9]+-norm\.mp4$')
     AND NEW.trailer_url IS NOT DISTINCT FROM NEW.media_url
     AND NOT EXISTS (SELECT 1 FROM public.post_bookings b
                      WHERE b.post_id = OLD.id AND b.review_status IN ('approved', 'launched')) THEN
    UPDATE public.post_bookings
       SET files = CASE WHEN NEW.media_url = ANY (files) THEN files ELSE files || NEW.media_url END,
           files_by_role = files_by_role || jsonb_build_object('media', NEW.media_url, 'trailer', NEW.trailer_url),
           live_media_changed_at = now(),
           updated_at = now()
     WHERE post_id = OLD.id;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
END;
$$;
ALTER FUNCTION public.guard_booked_post_edit() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_booked_post_edit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_booked_post_edit ON public.posts;
CREATE TRIGGER guard_booked_post_edit BEFORE UPDATE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_booked_post_edit();

-- 4. Deletes: through the server for a live booked post; every delete is stamped. -----------------
CREATE OR REPLACE FUNCTION public.guard_booked_post_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.post_bookings b
        WHERE b.post_id = OLD.id AND b.removed_at IS NULL AND b.booking_state IN ('open', 'paid')) THEN
    RAISE EXCEPTION 'booked_post_locked' USING ERRCODE = '42501';
  END IF;
  -- deletePost and the takedowns record why first; anything else is the creator's own delete of a
  -- refunded booking's post, or 'unknown' (account deletion, support). When the profile itself is
  -- being deleted (the auth user's cascade), its rows go with it and are not touched here.
  UPDATE public.post_bookings
     SET removed_at = now(),
         removed_reason = COALESCE(removed_reason,
                                   CASE WHEN auth.uid() = OLD.creator_id THEN 'creator' ELSE 'unknown' END),
         updated_at = now()
   WHERE post_id = OLD.id AND removed_at IS NULL
     AND EXISTS (SELECT 1 FROM public.profiles pr WHERE pr.id = OLD.creator_id);
  RETURN OLD;
END;
$$;
ALTER FUNCTION public.guard_booked_post_delete() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.guard_booked_post_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_booked_post_delete ON public.posts;
CREATE TRIGGER guard_booked_post_delete BEFORE DELETE ON public.posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_booked_post_delete();

-- 5. Frozen files. ---------------------------------------------------------------------------------
-- While the post is up, and after it is deleted until the delivery is settled (files_released_at),
-- so what the brand received (and, from phase 2, its copy) stays. A moderator's removal is not
-- frozen: the takedown copies evidence before it removes anything.
CREATE OR REPLACE FUNCTION public.is_booked_media(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.post_bookings
     WHERE files @> ARRAY[p_name]
       AND (removed_at IS NULL
            OR (files_released_at IS NULL
                AND COALESCE(removed_reason, 'unknown') NOT IN ('moderation', 'child_safety'))));
$$;
ALTER FUNCTION public.is_booked_media(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_booked_media(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_booked_media(text) TO authenticated, service_role;

-- The same restrictive pattern as 0018's suspended_no_update and 0019's suspended_no_delete. The
-- service role (the storage cleanup worker, the takedowns) is not bound by these.
DROP POLICY IF EXISTS booked_media_no_update ON storage.objects;
CREATE POLICY booked_media_no_update ON storage.objects
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'creator-media' OR NOT public.is_booked_media(name))
  WITH CHECK (bucket_id <> 'creator-media' OR NOT public.is_booked_media(name));
DROP POLICY IF EXISTS booked_media_no_delete ON storage.objects;
CREATE POLICY booked_media_no_delete ON storage.objects
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'creator-media' OR NOT public.is_booked_media(name));

-- The cleanup worker's check, one call per batch: the queued paths that must stay.
CREATE OR REPLACE FUNCTION public.frozen_booked_media(p_names text[])
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(array_agg(DISTINCT n ORDER BY n), '{}'::text[])
    FROM unnest(COALESCE(p_names, '{}'::text[])) n
   WHERE public.is_booked_media(n);
$$;
ALTER FUNCTION public.frozen_booked_media(text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.frozen_booked_media(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.frozen_booked_media(text[]) TO service_role;

-- 6. Releasing the files of a settled delivery (AD-SPEC 4.5, step 3). ------------------------------
-- A deleted booked post whose withdraw SokoSauti confirmed is settled when SokoSauti never had it or
-- withdrew or replaced it, when the booking was refunded or cancelled, or when it was paid more than
-- 30 days ago and the post was never approved. Approved posts stay frozen (phase 2 copies them first).
-- A moderator's removal is the takedown's to clean up and is never queued here.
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
            OR (b.paid_at < now() - interval '30 days' AND b.review_status NOT IN ('approved', 'launched')))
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
REVOKE ALL ON FUNCTION public.release_booked_files(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_booked_files(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
