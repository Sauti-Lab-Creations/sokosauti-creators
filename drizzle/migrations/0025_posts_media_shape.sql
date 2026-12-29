-- 0025: a post's media shape and length, and when its caption was last edited (create-v3 v3b, 7).
--
-- Four nullable columns on posts, written by the server only while MEDIA_SHAPE_ENABLED is on
-- (src/components/create/flags.ts):
--
--   media_width, media_height   the posted file's pixel size: the baked cover JPEG of a photo, or of
--                                a carousel's slide 1 (its cover: a slide nobody cropped is stored
--                                whole at its own shape, so other slides may each have another),
--                                a GIF's own size, a video's frame. The card and the post sheet size
--                                a carousel from slide 1. Set together or not at all
--                                (posts_media_shape_check), each 1 to 16384. Home, the post sheet
--                                and the Reels tab size their box from it before the media loads;
--                                posts without it are measured on load, as before.
--   duration_ms                  a video's or a reel's length (posts.type 'Reel' or 'Video') after
--                                any trim, 0 to 6 hours (posts_duration_check). The profile grid's
--                                video and reel tiles show it.
--   caption_edited_at            set by updatePostCaption (Edit caption, 3.7); the post sheet shows
--                                "Edited" when it is set.
--
-- createPost (src/lib/posts.server.ts) names the three shape columns in its explicit row only while
-- the flag is on, and refuses no shape and no length beyond these CHECKs: since 1 Nov 2026 a photo
-- nobody cropped posts whole at its own shape (the bake caps only its long edge, so a 1080 x 24000
-- scroll capture posts at 108 x 2400), and no kind has a length limit. Older clients send nothing.
-- Nothing here is a look, a crop or a trim setting: the files are the truth (V-1); these only
-- describe them.
--
-- posts_media_shape_check differs from the spec's text in one place: its second branch also says
-- both values are present. As written in the spec, a row with only one of the two passed (the
-- BETWEEN on the NULL one is NULL, so the CHECK was NULL, which a CHECK accepts);
-- scripts/verify-0025 proves the half pair is refused.
--
-- Grants, RLS and triggers are unchanged. The columns are covered by the table-level grants on posts
-- like caption: visitors and creators read them, a creator can update them on their own posts only
-- (posts_update_own) within the CHECKs, and the 0018 and 0019 suspension triggers still look only at
-- the author. 0021's guard_booked_post_edit names none of them, so a booked post stays locked by its
-- caption, title, cover and slides, and the creator's normaliser swap still passes (the swap keeps
-- the ratio, so it doesn't rewrite the size). create_booked_post (0021) doesn't copy them; createPost
-- sets them on a booked post afterwards with the service role.
--
-- Deploy order: apply this file while the live build has MEDIA_SHAPE_ENABLED = false (that build
-- never names the columns, and works with or without them), then publish the build that turns the
-- flag on. Ask the owner before each production step.
--
-- Apply by hand (never drizzle-kit migrate), as one transaction: psql -v ON_ERROR_STOP=1 -1 -f
-- 0025_posts_media_shape.sql (or the SQL editor). Record it in drizzle.__drizzle_migrations with
-- created_at = 1792417084287 (its "when" in meta/_journal.json) and hash = the sha256 of this file as
-- committed (sha256sum drizzle/migrations/0025_posts_media_shape.sql), only after it printed COMMIT.
-- Locks: ADD COLUMN takes an ACCESS EXCLUSIVE lock on posts (no rewrite: nullable, no default),
-- and in this one-transaction apply it is held until COMMIT, so both VALIDATE CONSTRAINT scans of
-- posts run under it too: every read and write of posts (Home, the post sheet, likes, view counts)
-- waits until the apply commits, for about as long as two scans of posts take. Adding the CHECKs
-- NOT VALID and validating them only lets reads and writes go on when VALIDATE runs in a later
-- transaction; here it doesn't. lock_timeout is 3 s: if posts is busy the apply gives up and changes
-- nothing, so run it again in a quieter moment.
-- Safe to re-run. It needs none of 0020 to 0024, nor 0026 (applied in production before this one;
-- it touches none of these columns, and this file's created_at below 0026's is fine: both are
-- applied by hand, never by drizzle-kit migrate). scripts/verify-0025/run.sh applies it twice on a
-- local PostgreSQL built from the repo's migrations (0000 to 0019, then 0021, 0023 and 0026 in
-- production's order, production's columns) and checks the columns, the CHECKs, the grants and
-- 0021's guard.
--
-- Manual verification (as postgres):
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'posts'
--      AND column_name IN ('media_width', 'media_height', 'duration_ms', 'caption_edited_at')
--    ORDER BY column_name;
--   -- caption_edited_at | timestamp with time zone | YES
--   -- duration_ms       | integer                  | YES
--   -- media_height      | integer                  | YES
--   -- media_width       | integer                  | YES
--   SELECT conname, convalidated FROM pg_constraint
--    WHERE conrelid = 'public.posts'::regclass
--      AND conname IN ('posts_media_shape_check', 'posts_duration_check') ORDER BY conname;
--   -- posts_duration_check | t
--   -- posts_media_shape_check | t
--
-- Rollback (only while the live build has MEDIA_SHAPE_ENABLED = false; no code reads them then):
--   ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_media_shape_check,
--     DROP CONSTRAINT IF EXISTS posts_duration_check;
--   ALTER TABLE public.posts DROP COLUMN IF EXISTS media_width, DROP COLUMN IF EXISTS media_height,
--     DROP COLUMN IF EXISTS duration_ms, DROP COLUMN IF EXISTS caption_edited_at;
--   NOTIFY pgrst, 'reload schema';

SET LOCAL lock_timeout = '3s';
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS media_width integer,
  ADD COLUMN IF NOT EXISTS media_height integer,
  ADD COLUMN IF NOT EXISTS duration_ms integer,
  ADD COLUMN IF NOT EXISTS caption_edited_at timestamptz;
DO $$ BEGIN
  ALTER TABLE public.posts ADD CONSTRAINT posts_media_shape_check CHECK (
    (media_width IS NULL AND media_height IS NULL)
    OR (media_width IS NOT NULL AND media_height IS NOT NULL
        AND media_width BETWEEN 1 AND 16384 AND media_height BETWEEN 1 AND 16384)) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.posts ADD CONSTRAINT posts_duration_check
    CHECK (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 21600000) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.posts VALIDATE CONSTRAINT posts_media_shape_check;
ALTER TABLE public.posts VALIDATE CONSTRAINT posts_duration_check;
NOTIFY pgrst, 'reload schema';
