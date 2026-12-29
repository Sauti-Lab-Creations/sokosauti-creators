-- After 0025. Every scenario runs in a transaction that is rolled back, so the file can run again
-- after a second apply and give the same answers.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
\set A '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'''
\set K1 '''11111111-1111-4111-8111-111111111111'''
\set P2 '''00000000-0000-4000-8000-000000000002'''
\set P5 '''00000000-0000-4000-8000-000000000005'''
\set P10 '''00000000-0000-4000-8000-000000000010'''

-- 1. The columns and the CHECKs. ----------------------------------------------------------------
SELECT zz.ok(zz.cols25() = 'caption_edited_at timestamp with time zone YES -, duration_ms integer YES -, media_height integer YES -, media_width integer YES -',
             'T1 media_width, media_height, duration_ms integer and caption_edited_at timestamptz: nullable, no default');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.posts
                          WHERE media_width IS NOT NULL OR media_height IS NOT NULL
                             OR duration_ms IS NOT NULL OR caption_edited_at IS NOT NULL),
             'T1 every existing post reads NULL in all four (nothing is backfilled)');
SELECT zz.ok((SELECT convalidated FROM pg_constraint
               WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_media_shape_check')
             AND (SELECT convalidated FROM pg_constraint
                   WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_duration_check'),
             'T2 both CHECKs exist and are validated');
SELECT zz.ok((SELECT pg_get_constraintdef(oid) FROM pg_constraint
               WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_duration_check')
             = 'CHECK (((duration_ms IS NULL) OR ((duration_ms >= 0) AND (duration_ms <= 21600000))))',
             'T2 posts_duration_check: NULL or 0 to 6 hours in ms');
SELECT zz.ok((SELECT pg_get_constraintdef(oid) FROM pg_constraint
               WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_media_shape_check')
             LIKE '%media_width IS NOT NULL%media_height IS NOT NULL%',
             'T2 posts_media_shape_check says both values are present on its second branch');

BEGIN;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_width = 1080 WHERE id = '00000000-0000-4000-8000-000000000002'$q$)
             LIKE '23514%posts_media_shape_check%', 'T3 a width without a height is refused');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_height = 1350 WHERE id = '00000000-0000-4000-8000-000000000002'$q$)
             LIKE '23514%posts_media_shape_check%', 'T3 a height without a width is refused');
SELECT zz.ok(zz.raises($q$INSERT INTO public.posts (creator_id, type, title, cover_url, media_width) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Photo', 'Half', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/h.jpg', 1080)$q$)
             LIKE '23514%posts_media_shape_check%', 'T3 and so is a new post with only one of them');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_width = 0, media_height = 1350 WHERE id = '00000000-0000-4000-8000-000000000002'$q$)
             LIKE '23514%', 'T3 a width of 0 is refused');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_width = 1080, media_height = 16385 WHERE id = '00000000-0000-4000-8000-000000000002'$q$)
             LIKE '23514%', 'T3 a height over 16384 is refused');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_width = 1080, media_height = 1350 WHERE id = '00000000-0000-4000-8000-000000000002'$q$) = 'none'
             AND zz.raises($q$UPDATE public.posts SET media_width = 16384, media_height = 1 WHERE id = '00000000-0000-4000-8000-000000000002'$q$) = 'none'
             AND zz.raises($q$UPDATE public.posts SET media_width = NULL, media_height = NULL WHERE id = '00000000-0000-4000-8000-000000000002'$q$) = 'none',
             'T3 both together within 1..16384 are taken, and both can go back to NULL');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET duration_ms = -1 WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '23514%posts_duration_check%'
             AND zz.raises($q$UPDATE public.posts SET duration_ms = 21600001 WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '23514%posts_duration_check%',
             'T3 a negative length, or one over 6 hours, is refused');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET duration_ms = 0 WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none'
             AND zz.raises($q$UPDATE public.posts SET duration_ms = 21600000 WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none'
             AND zz.raises($q$UPDATE public.posts SET duration_ms = 90500 WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T3 0, 90.5 s and exactly 6 hours are taken');
SELECT zz.ok(zz.raises($q$INSERT INTO public.posts (creator_id, type, title, cover_url, media_width, media_height, duration_ms, caption_edited_at) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Reel', 'Whole', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/w.jpg', 1080, 1920, 41500, now())$q$) = 'none',
             'T3 a new post with all four is taken');
ROLLBACK;

-- 2. Who reads and writes them. -------------------------------------------------------------------
SELECT zz.ok((SELECT bool_and(has_column_privilege(r, 'public.posts', c, 'SELECT'))
                FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r,
                     unnest(ARRAY['media_width', 'media_height', 'duration_ms', 'caption_edited_at']) c),
             'T4 visitors, creators and the service role can select all four (the table-level grants)');
SELECT zz.ok((SELECT bool_and(has_column_privilege('authenticated', 'public.posts', c, 'UPDATE'))
                FROM unnest(ARRAY['media_width', 'media_height', 'duration_ms', 'caption_edited_at']) c),
             'T4 creators hold UPDATE on them (the table-level grant; RLS keeps it to their own posts)');
BEGIN;
DO $$ BEGIN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); END $$;
SET LOCAL ROLE anon;
SELECT zz.ok(zz.raises($q$SELECT media_width, media_height, duration_ms, caption_edited_at FROM public.posts$q$) = 'none',
             'T4 a visitor''s request reads the four columns');
WITH u AS (UPDATE public.posts SET caption_edited_at = now(), duration_ms = 1 RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM u) = 0, 'T4 and changes none of them on any post (no update policy for visitors)');
ROLLBACK;
BEGIN;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
WITH u AS (UPDATE public.posts SET caption = 'Market day, edited', caption_edited_at = now(),
                                   media_width = 1152, media_height = 1440
            WHERE id = '00000000-0000-4000-8000-000000000002' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM u) = 1,
             'T5 a creator edits their own caption and stamps caption_edited_at with their own session (updatePostCaption)');
WITH u AS (UPDATE public.posts SET caption_edited_at = now() WHERE id = '00000000-0000-4000-8000-000000000010' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM u) = 0, 'T5 but not another creator''s post (posts_update_own)');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_height = NULL WHERE id = '00000000-0000-4000-8000-000000000002'$q$) LIKE '23514%',
             'T5 and the CHECKs hold for their own session too (dropping one of the pair is refused)');
ROLLBACK;
BEGIN;
INSERT INTO public.account_suspensions (user_id, reason) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'verify-0025');
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET caption = 'x', caption_edited_at = now() WHERE id = '00000000-0000-4000-8000-000000000002'$q$) = 'none',
             'T5 0018''s suspension trigger on posts is on INSERT only, so updatePostCaption refuses a suspended account itself');
ROLLBACK;

-- 3. 0021's guard names none of them. -----------------------------------------------------------
SELECT zz.ok(pg_get_functiondef('public.guard_booked_post_edit()'::regprocedure) !~ '(media_width|media_height|duration_ms|caption_edited_at)',
             'T6 guard_booked_post_edit doesn''t name the four columns');
BEGIN;
SELECT public.bind_booked_post(:P5, :A, :K1, 'SS-11111111', 'reel', NULL, 'Kilimo Fresh Ltd') AS _ \gset
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET caption = 'changed' WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T6 a booked post''s caption is still locked');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET caption = 'changed', title = 'changed', caption_edited_at = now() WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T6 by its caption, with or without caption_edited_at');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET caption_edited_at = now() WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none'
             AND zz.raises($q$UPDATE public.posts SET media_width = 1080, media_height = 1920, duration_ms = 41500 WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T6 the four columns lock nothing on their own (they describe the files, never change them)');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T7 the creator''s own normaliser swap still goes through on a booked reel with a stored size');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok((SELECT files_by_role ->> 'media' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4'
                FROM public.post_bookings WHERE post_id = :P5)
             AND (SELECT media_width = 1080 AND media_height = 1920 AND duration_ms = 41500
                    FROM public.posts WHERE id = :P5),
             'T7 the swap is recorded for the brand and the stored size stays (the swap keeps the ratio)');
ROLLBACK;

-- 4. A booked post: create_booked_post, then createPost's service-role update. -------------------
BEGIN;
DO $$ BEGIN PERFORM zz.as_service(); END $$;
SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000025', 'creator_id', :A, 'type', 'Reel',
                     'title', 'Kitenge reel', 'caption', 'For the shop', 'cover_url', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/25-cover.jpg',
                     'media_url', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/25.mp4', 'trailer_url', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/25.mp4',
                     'media_width', 1080, 'media_height', 1920, 'duration_ms', 41500),
  :K1, 'SS-11111111', 'reel', NULL, 'Kilimo Fresh Ltd') ->> 'duplicate' AS dup \gset
SELECT zz.ok(:'dup' = 'false' AND (SELECT media_width IS NULL AND duration_ms IS NULL FROM public.posts
                                   WHERE id = '00000000-0000-4000-8000-000000000025'),
             'T8 create_booked_post still makes a booked post, and leaves the four columns NULL');
WITH u AS (UPDATE public.posts SET media_width = 1080, media_height = 1920, duration_ms = 41500
            WHERE id = '00000000-0000-4000-8000-000000000025' AND creator_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
           RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM u) = 1,
             'T8 createPost''s follow-up update with the service role sets them on the booked post');
ROLLBACK;
