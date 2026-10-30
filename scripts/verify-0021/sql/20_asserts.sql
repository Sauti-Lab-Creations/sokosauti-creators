-- After 0021. Every scenario runs in a transaction that is rolled back, so the file can run again
-- after a second apply and give the same answers.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
\set A '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'''
\set B '''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'''
\set S '''55555555-5555-4555-8555-555555555555'''
\set K1 '''11111111-1111-4111-8111-111111111111'''
\set K2 '''22222222-2222-4222-8222-222222222222'''
\set P1 '''00000000-0000-4000-8000-000000000001'''
\set P2 '''00000000-0000-4000-8000-000000000002'''
\set P4 '''00000000-0000-4000-8000-000000000004'''
\set P5 '''00000000-0000-4000-8000-000000000005'''
\set P6 '''00000000-0000-4000-8000-000000000006'''
\set P10 '''00000000-0000-4000-8000-000000000010'''

-- A new reel for booking 1, as createPost sends it (service role; creator_id from the session).
CREATE OR REPLACE FUNCTION pg_temp.reel(p_id uuid, p_creator uuid, p_booking uuid, p_slots integer,
                                        p_cover text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.create_booked_post(
    jsonb_build_object('id', p_id, 'creator_id', p_creator, 'type', 'Reel', 'title', 'Kitenge reel',
                       'caption', 'For the shop', 'category', 'Fashion', 'industry', 'Fashion', 'is_hd', true,
                       'cover_url', COALESCE(p_cover, p_creator::text || '/1-cover.jpg'),
                       'media_url', p_creator::text || '/1.mp4', 'trailer_url', p_creator::text || '/1.mp4',
                       'slides', '[]'::jsonb, 'video_normalized', false),
    p_booking, 'SS-' || upper(left(p_booking::text, 8)), 'reel', p_slots,
    'Kilimo Fresh Ltd', 'brand-profile-1', 'KilimoFresh', 'https://cdn.example.com/k.png',
    '2026-11-30 23:59:59+00') $$;

-- 1. The table, its grants and its constraints. -------------------------------------------------
SELECT zz.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.post_bookings'::regclass),
             'T1 post_bookings has RLS on');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'post_bookings'), 'T1 and no policy at all');
SELECT zz.ok(NOT has_table_privilege('authenticated', 'public.post_bookings', 'SELECT')
             AND NOT has_table_privilege('authenticated', 'public.post_bookings', 'INSERT')
             AND NOT has_table_privilege('authenticated', 'public.post_bookings', 'UPDATE')
             AND NOT has_table_privilege('anon', 'public.post_bookings', 'SELECT'),
             'T1 creators and visitors can neither read nor write it');
SELECT zz.ok(has_table_privilege('service_role', 'public.post_bookings', 'SELECT')
             AND has_table_privilege('service_role', 'public.post_bookings', 'INSERT')
             AND has_table_privilege('service_role', 'public.post_bookings', 'UPDATE')
             AND has_table_privilege('service_role', 'public.post_bookings', 'DELETE'),
             'T1 the service role does everything');
BEGIN;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises('SELECT 1 FROM public.post_bookings') LIKE '42501%', 'T1 a signed-in read is refused');
ROLLBACK;

SELECT zz.ok(
  NOT has_function_privilege('authenticated', 'public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.create_booked_post(jsonb, uuid, text, text, integer, text, text, text, text, timestamptz)', 'EXECUTE'),
  'T2 create_booked_post: service role only');
SELECT zz.ok(
  NOT has_function_privilege('authenticated', 'public.bind_booked_post(uuid, uuid, uuid, text, text, integer, text, text, text, text, timestamptz)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.bind_booked_post(uuid, uuid, uuid, text, text, integer, text, text, text, text, timestamptz)', 'EXECUTE'),
  'T2 bind_booked_post: service role only');
SELECT zz.ok(
  NOT has_function_privilege('authenticated', 'public.frozen_booked_media(text[])', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.release_booked_files(integer)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.frozen_booked_media(text[])', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.release_booked_files(integer)', 'EXECUTE'),
  'T2 frozen_booked_media and release_booked_files: service role only');
SELECT zz.ok(
  has_function_privilege('authenticated', 'public.is_booked_media(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.is_booked_media(text)', 'EXECUTE'),
  'T2 is_booked_media: signed-in requests (the storage policies), not visitors');
SELECT zz.ok((SELECT bool_and(p.prosecdef AND p.proconfig @> ARRAY['search_path=public, pg_temp'])
                FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                 AND p.proname IN ('create_booked_post', 'bind_booked_post', 'guard_booked_post_edit',
                                   'guard_booked_post_delete', 'is_booked_media', 'frozen_booked_media',
                                   'release_booked_files')),
             'T2 every new function is SECURITY DEFINER with a fixed search_path');
SELECT zz.ok(NOT has_function_privilege('authenticated', 'public.guard_booked_post_edit()', 'EXECUTE')
             AND NOT has_function_privilege('authenticated', 'public.guard_booked_post_delete()', 'EXECUTE'),
             'T2 the trigger functions are executable by no client');

BEGIN;
SELECT zz.ok(zz.raises($q$INSERT INTO public.post_bookings (post_id, creator_id, booking_id, campaign_code, content_type, files, files_by_role)
  VALUES (gen_random_uuid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), 'SS-1234abcd', 'reel', '{x}', '{}')$q$) LIKE '23514%',
  'T3 a campaign code must be SS- and 8 upper-case hex');
SELECT zz.ok(zz.raises($q$INSERT INTO public.post_bookings (post_id, creator_id, booking_id, campaign_code, content_type, files, files_by_role, brand_username)
  VALUES (gen_random_uuid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), 'SS-1234ABCD', 'reel', '{x}', '{}', 'Kilimo')$q$) LIKE '23514%',
  'T3 a brand username is SokoSauti''s lower-case form');
SELECT zz.ok(zz.raises($q$INSERT INTO public.post_bookings (post_id, creator_id, booking_id, campaign_code, content_type, files, files_by_role, brand_logo_url)
  VALUES (gen_random_uuid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), 'SS-1234ABCD', 'reel', '{x}', '{}', 'http://x/y.png')$q$) LIKE '23514%',
  'T3 a brand logo is https');
SELECT zz.ok(zz.raises($q$INSERT INTO public.post_bookings (post_id, creator_id, booking_id, campaign_code, content_type, files, files_by_role)
  VALUES (gen_random_uuid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), 'SS-1234ABCD', 'story', '{x}', '{}')$q$) LIKE '23514%',
  'T3 a content type is photo, reel, video or post');
SELECT zz.ok(zz.raises($q$INSERT INTO public.post_bookings (post_id, creator_id, booking_id, campaign_code, content_type, files, files_by_role)
  VALUES (gen_random_uuid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), 'SS-1234ABCD', 'reel', '{}', '{}')$q$) LIKE '23514%',
  'T3 a booked post has at least one file');
SELECT zz.ok(zz.raises($q$INSERT INTO public.post_bookings (post_id, creator_id, booking_id, campaign_code, content_type, files, files_by_role)
  VALUES (gen_random_uuid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), 'SS-1234ABCD', 'reel', '{x}', '[]')$q$) LIKE '23514%',
  'T3 files_by_role is an object');
SELECT zz.ok(zz.raises($q$INSERT INTO public.post_bookings (post_id, creator_id, booking_id, campaign_code, content_type, files, files_by_role, review_status)
  VALUES (gen_random_uuid(), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', gen_random_uuid(), 'SS-1234ABCD', 'reel', '{x}', '{}', 'rejected')$q$) LIKE '23514%',
  'T3 review_status is one of the relay''s statuses');
ROLLBACK;

-- 2. create_booked_post. ------------------------------------------------------------------------
BEGIN;
DO $$ BEGIN PERFORM zz.as_service(); END $$;
SELECT zz.ok(pg_temp.reel(:P1, :A, :K1, 1) = '{"post_id": "00000000-0000-4000-8000-000000000001", "duplicate": false}'::jsonb,
             'T4 the service role makes a booked reel: post and row together');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok((SELECT collab_brand = 'Kilimo Fresh Ltd' AND type = 'Reel' AND caption = 'For the shop' AND is_hd
                     AND NOT video_normalized AND creator_id = :A
                FROM public.posts WHERE id = :P1), 'T4 the post has SokoSauti''s brand name, not the creator''s');
SELECT zz.ok((SELECT booking_id = :K1 AND campaign_code = 'SS-11111111' AND brand_name = 'Kilimo Fresh Ltd'
                     AND brand_user_id = 'brand-profile-1' AND brand_username = 'kilimofresh'
                     AND brand_logo_url = 'https://cdn.example.com/k.png' AND content_type = 'reel'
                     AND files = ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4']
                     AND files_by_role = '{"cover": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1-cover.jpg", "media": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4", "trailer": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4", "slides": []}'::jsonb
                     AND booking_state = 'open' AND delivery_status = 'pending' AND review_status = 'none'
                     AND ends_at = '2026-11-30 23:59:59+00' AND removed_at IS NULL
                FROM public.post_bookings WHERE post_id = :P1),
             'T4 the row: booking, brand (username lower-cased), files once each, files_by_role, open and pending');
-- A function's writes are not seen by the statement that calls it: each check reads in its own.
SELECT pg_temp.reel(:P1, :A, :K1, 1) ->> 'duplicate' AS dup \gset
SELECT zz.ok(:'dup' = 'true'
             AND (SELECT count(*) FROM public.posts WHERE id = :P1) = 1
             AND (SELECT count(*) FROM public.post_bookings WHERE post_id = :P1) = 1,
             'T5 a retry (same id, creator, booking) is a duplicate, even with no slot left');
SELECT zz.ok(zz.raises($q$SELECT pg_temp.reel('00000000-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 1)$q$)
             LIKE '23505%post_already_booked%', 'T6 the same post for another booking is refused');
SELECT zz.ok(zz.raises($q$SELECT pg_temp.reel('00000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 1)$q$)
             LIKE 'P0001%type_full%', 'T7 a second reel when one slot was left: type_full');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.posts WHERE id = '00000000-0000-4000-8000-0000000000a1'), 'T7 and no post');
SELECT zz.ok(pg_temp.reel('00000000-0000-4000-8000-0000000000a1', :A, :K1, 2) ->> 'duplicate' = 'false',
             'T7 with two slots it is made');
UPDATE public.post_bookings SET delivery_status = 'delivered' WHERE post_id IN (:P1, '00000000-0000-4000-8000-0000000000a1');
SELECT zz.ok(pg_temp.reel('00000000-0000-4000-8000-0000000000a2', :A, :K1, 1) ->> 'duplicate' = 'false',
             'T7 delivered posts are SokoSauti''s to count (slots_left already leaves them out), not here');
ROLLBACK;

BEGIN;
SELECT zz.ok(zz.raises($q$SELECT public.create_booked_post(
    '{"id": "00000000-0000-4000-8000-0000000000b1", "creator_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "type": "Reel", "title": "t", "cover_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/c.jpg", "media_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/m.mp4"}',
    '11111111-1111-4111-8111-111111111111', 'SS-22222222', 'reel', 1)$q$) LIKE '22023%invalid_campaign_code%',
  'T8 a campaign code that is not the booking''s is refused');
SELECT zz.ok(zz.raises($q$SELECT public.create_booked_post(
    '{"id": "00000000-0000-4000-8000-0000000000b2", "creator_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "type": "Photo", "title": "t", "cover_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/c.jpg"}',
    '11111111-1111-4111-8111-111111111111', 'SS-11111111', 'reel', 1)$q$) LIKE '22023%content_type_mismatch%',
  'T9 a photo can''t be delivered as a reel');
SELECT zz.ok(zz.raises($q$SELECT pg_temp.reel('00000000-0000-4000-8000-0000000000b3', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 1, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/10.jpg')$q$)
             LIKE '42501%foreign_media%', 'T10 a cover in another creator''s folder is refused (foreign_media)');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.posts
                          WHERE id IN ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2',
                                       '00000000-0000-4000-8000-0000000000b3')),
             'T8 to T10 leave no post behind');
SELECT zz.ok(zz.raises($q$SELECT pg_temp.reel('00000000-0000-4000-8000-0000000000b4', '55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', 1)$q$)
             LIKE '42501%account_suspended%', 'T11 a suspended creator can''t post a booked post (0018 trigger)');
SELECT zz.ok(zz.raises($q$SELECT pg_temp.reel('00000000-0000-4000-8000-000000000010', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 1)$q$)
             LIKE '42501%post_not_yours%', 'T13 an id that is another creator''s post is refused');
SELECT zz.ok((SELECT collab_brand IS NULL AND creator_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' FROM public.posts WHERE id = :P10)
             AND NOT EXISTS (SELECT 1 FROM public.post_bookings WHERE post_id = :P10),
             'T13 and that post is untouched');
SELECT public.create_booked_post(
    '{"id": "00000000-0000-4000-8000-0000000000b5", "creator_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "type": "Reel", "title": "t", "cover_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/c.jpg", "media_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/m.mp4"}',
    '11111111-1111-4111-8111-111111111111', 'SS-11111111', 'reel', 1,
    '  ' || repeat('N', 120), NULL, 'bad name!', 'http://cdn.example.com/k.png') AS _ \gset
SELECT zz.ok((SELECT char_length(brand_name) = 80 AND brand_username IS NULL AND brand_logo_url IS NULL
                FROM public.post_bookings WHERE post_id = '00000000-0000-4000-8000-0000000000b5')
             AND (SELECT char_length(collab_brand) = 80 FROM public.posts WHERE id = '00000000-0000-4000-8000-0000000000b5'),
             'T12 brand fields that don''t fit are cut (name) or left out (username, an http logo)');
SELECT public.create_booked_post(
    '{"id": "00000000-0000-4000-8000-0000000000b6", "creator_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "type": "Reel", "title": "t", "cover_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/c.jpg", "media_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/m.mp4"}',
    '11111111-1111-4111-8111-111111111111', 'SS-11111111', 'reel', 2, NULL, NULL, 'kilimo') AS _ \gset
SELECT zz.ok((SELECT collab_brand = 'kilimo' FROM public.posts WHERE id = '00000000-0000-4000-8000-0000000000b6'),
             'T12 a brand with no business name: collab_brand is its username');
SELECT zz.ok((public.create_booked_post(
    '{"id": "00000000-0000-4000-8000-0000000000b7", "creator_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "type": "Reel", "title": "t", "cover_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/c.jpg", "media_url": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/m.mp4", "location": "Westlands"}',
    '11111111-1111-4111-8111-111111111111', 'SS-11111111', 'reel', 3) ->> 'duplicate') = 'false',
  'T12 a location is accepted and dropped while posts.location (0020) does not exist');
ROLLBACK;

BEGIN;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$SELECT pg_temp.reel('00000000-0000-4000-8000-0000000000c1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 1)$q$)
             LIKE '42501%permission denied%', 'T14 a signed-in creator can''t call create_booked_post');
SELECT zz.ok(zz.raises($q$SELECT public.bind_booked_post('00000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'SS-11111111', 'photo', NULL)$q$)
             LIKE '42501%permission denied%', 'T14 nor bind_booked_post');
ROLLBACK;

-- 3. bind_booked_post: a post made without its row (an older build, or before this migration). ----
BEGIN;
SELECT public.bind_booked_post(:P2, :A, :K1, 'SS-11111111', 'post', NULL, 'Kilimo Fresh Ltd', 'brand-profile-1', 'kilimofresh') ->> 'duplicate' AS dup \gset
SELECT zz.ok(:'dup' = 'false'
  AND (SELECT files = ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-a.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-b.jpg']
              AND files_by_role -> 'slides' = '["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-a.jpg", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-b.jpg"]'::jsonb
              AND files_by_role -> 'media' = 'null'::jsonb AND content_type = 'post'
         FROM public.post_bookings WHERE post_id = :P2)
  AND (SELECT collab_brand = 'Kilimo Fresh Ltd' FROM public.posts WHERE id = :P2),
  'T15 an existing carousel is bound as a post: every slide frozen, collab_brand set by the server');
SELECT zz.ok((public.bind_booked_post(:P2, :A, :K1, 'SS-11111111', 'post', NULL) ->> 'duplicate') = 'true',
             'T15 binding it again is a duplicate');
SELECT public.bind_booked_post(:P4, :A, :K1, 'SS-11111111', 'video', NULL) ->> 'duplicate' AS dup \gset
SELECT zz.ok(:'dup' = 'false'
  AND (SELECT files = ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/4-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/4.mp4']
              AND files_by_role -> 'trailer' = 'null'::jsonb
         FROM public.post_bookings WHERE post_id = :P4),
  'T16 a trailer a helper normalised into another folder is not the creator''s file and is left out');
SELECT zz.ok(zz.raises($q$SELECT public.bind_booked_post('00000000-0000-4000-8000-000000000006', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'SS-11111111', 'video', NULL)$q$)
             LIKE '42501%foreign_media%', 'T16 a cover in another folder is refused');
SELECT zz.ok(zz.raises($q$SELECT public.bind_booked_post('00000000-0000-4000-8000-0000000000ff', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'SS-11111111', 'video', NULL)$q$)
             LIKE 'P0002%post_not_found%', 'T17 a post that does not exist is post_not_found');
ROLLBACK;

-- 4. guard_booked_post_edit. ---------------------------------------------------------------------
BEGIN;
SELECT public.bind_booked_post(:P5, :A, :K1, 'SS-11111111', 'reel', NULL, 'Kilimo Fresh Ltd') AS _ \gset
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET caption = 'changed' WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T18 the creator can''t change the caption of a booked post');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET collab_brand = 'Someone else' WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T18 nor the brand');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET cover_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/other.jpg' WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T18 nor the cover');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET category = 'Food', views = views + 1, watch_sessions = watch_sessions + 1 WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T19 topic, views and watch counters stay writable');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T22 a media swap that is not the normaliser''s file is refused');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/1800000000000-norm.mp4', trailer_url = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/1800000000000-norm.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T22 nor one in another creator''s folder');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T20 the creator''s own normaliser swap goes through');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok((SELECT files @> ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5.mov', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4']
                     AND files_by_role ->> 'media' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4'
                     AND files_by_role ->> 'trailer' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4'
                     AND files_by_role ->> 'cover' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5-cover.jpg'
                     AND live_media_changed_at IS NOT NULL
                FROM public.post_bookings WHERE post_id = :P5),
             'T20 the new file joins files (the original stays frozen) and files_by_role follows it');
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1900000000000-norm.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1900000000000-norm.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T21 a second swap is refused (the normaliser runs once)');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET video_normalized = false WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T21 nor can the flag be set back to false to re-arm it');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1900000000000-norm.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1900000000000-norm.mp4', video_normalized = false WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T21 nor in the same statement as a swap');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok((SELECT video_normalized AND media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4'
                FROM public.posts WHERE id = :P5)
             AND (SELECT files_by_role ->> 'media' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4'
                    FROM public.post_bookings WHERE post_id = :P5),
             'T21 the post and files_by_role still hold the one swap');
DO $$ BEGIN PERFORM zz.as_service(); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET caption = 'scrubbed by a moderator' WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T23 the service role still edits (moderation, the server)');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
UPDATE public.post_bookings SET booking_state = 'refunded' WHERE post_id = :P5;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET caption = 'mine again' WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T25 a refunded booking''s post is the creator''s to edit again');
ROLLBACK;

-- After the brand approved: the reel the normaliser hasn't reached keeps the file SokoSauti
-- reviewed (the brand's copy is made from files_by_role), and a photo is never swapped to a video.
BEGIN;
SELECT public.bind_booked_post(:P5, :A, :K1, 'SS-11111111', 'reel', NULL, 'Kilimo Fresh Ltd') AS _ \gset
UPDATE public.post_bookings SET review_status = 'approved' WHERE post_id = :P5;
UPDATE public.posts SET video_normalized = false WHERE id = :P2;
SELECT public.bind_booked_post(:P2, :A, :K1, 'SS-11111111', 'post', NULL) AS _ \gset
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1800000000000-norm.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000005'$q$)
             LIKE '42501%booked_post_locked%', 'T21 the normaliser swap is refused once the brand approved the reel');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000005'$q$) = 'none',
             'T21 marking it normalised without a swap still goes through (markMyPostNormalized)');
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/9-norm.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/9-norm.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000002'$q$)
             LIKE '42501%booked_post_locked%', 'T21 a booked photo is never swapped to a video, even one marked not normalised');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
UPDATE public.post_bookings SET review_status = 'pending_review' WHERE post_id = :P2;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$UPDATE public.posts SET media_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/9-norm.mp4', trailer_url = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/9-norm.mp4', video_normalized = true WHERE id = '00000000-0000-4000-8000-000000000002'$q$)
             LIKE '42501%booked_post_locked%', 'T21 nor while it waits for review');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok((SELECT media_url IS NULL FROM public.posts WHERE id = :P2)
             AND (SELECT files_by_role ->> 'media' FROM public.post_bookings WHERE post_id = :P2) IS NULL
             AND (SELECT files_by_role ->> 'media' = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5.mov'
                    FROM public.post_bookings WHERE post_id = :P5),
             'T21 neither post nor its files_by_role changed');
ROLLBACK;

-- 5. guard_booked_post_delete. -------------------------------------------------------------------
BEGIN;
SELECT pg_temp.reel(:P1, :A, :K1, 1) AS _ \gset
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$DELETE FROM public.posts WHERE id = '00000000-0000-4000-8000-000000000001'$q$)
             LIKE '42501%booked_post_locked%', 'T26 a signed-in delete of a live booked post is refused (deletePost does it)');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok(EXISTS (SELECT 1 FROM public.posts WHERE id = :P1), 'T26 the post is still there');
DO $$ BEGIN PERFORM zz.as_service(); END $$;
UPDATE public.post_bookings SET removed_reason = 'creator' WHERE post_id = :P1;
DELETE FROM public.posts WHERE id = :P1;
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok((SELECT removed_at IS NOT NULL AND removed_reason = 'creator' FROM public.post_bookings WHERE post_id = :P1)
             AND NOT EXISTS (SELECT 1 FROM public.posts WHERE id = :P1),
             'T27 deletePost''s path: reason recorded first, the service role deletes, removed_at stamped, the row stays');
ROLLBACK;

BEGIN;
SELECT pg_temp.reel(:P1, :A, :K1, 1) AS _ \gset
UPDATE public.post_bookings SET booking_state = 'refunded' WHERE post_id = :P1;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$DELETE FROM public.posts WHERE id = '00000000-0000-4000-8000-000000000001'$q$) = 'none',
             'T28 a refunded booking''s post is deleted with the creator''s own session');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok((SELECT removed_at IS NOT NULL AND removed_reason = 'creator' FROM public.post_bookings WHERE post_id = :P1),
             'T28 stamped as the creator''s');
ROLLBACK;

BEGIN;
SELECT pg_temp.reel(:P1, :A, :K1, 1) AS _ \gset
DELETE FROM public.posts WHERE id = :P1;
SELECT zz.ok((SELECT removed_reason = 'unknown' FROM public.post_bookings WHERE post_id = :P1),
             'T29 a delete with no reason recorded is unknown');
ROLLBACK;

BEGIN;
SELECT pg_temp.reel(:P1, :A, :K1, 1) AS _ \gset
SELECT public.bind_booked_post(:P2, :A, :K1, 'SS-11111111', 'post', NULL) AS _ \gset
SELECT public.delete_creator_account_data(:A) ->> 'ok' AS deleted \gset
SELECT zz.ok(:'deleted' = 'true'
             AND NOT EXISTS (SELECT 1 FROM public.post_bookings WHERE creator_id = :A)
             AND NOT EXISTS (SELECT 1 FROM public.posts WHERE creator_id = :A),
             'T30 account deletion (0016) runs through: posts deleted, then the rows go with the profile');
ROLLBACK;

BEGIN;
SELECT pg_temp.reel(:P1, :A, :K1, 1) AS _ \gset
SELECT public.bind_booked_post(:P2, :A, :K1, 'SS-11111111', 'post', NULL) AS _ \gset
DELETE FROM auth.users WHERE id = :A;
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.post_bookings WHERE creator_id = :A)
             AND NOT EXISTS (SELECT 1 FROM public.posts WHERE creator_id = :A),
             'T30 deleting the auth user cascades through posts and post_bookings in one statement');
ROLLBACK;

-- 6. Frozen files: is_booked_media and the storage policies. ----------------------------------------
BEGIN;
SELECT pg_temp.reel(:P1, :A, :K1, 1) AS _ \gset
SELECT zz.ok(public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4')
             AND public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1-cover.jpg')
             AND NOT public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/loose.jpg')
             AND NOT public.is_booked_media(NULL),
             'T31 a live booked post''s files are booked media; anything else is not');
DO $$ BEGIN
  PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  PERFORM set_config('storage.allow_delete_query', 'true', true);
END $$;
WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'creator-media' AND name = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM d) = 0, 'T32 the creator can''t delete a frozen file (the policy hides it)');
WITH u AS (UPDATE storage.objects SET metadata = '{"x": 1}' WHERE bucket_id = 'creator-media' AND name = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1-cover.jpg' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM u) = 0, 'T32 nor overwrite it');
WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'creator-media' AND name = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/loose.jpg' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM d) = 1, 'T32 their other files are theirs to delete as before');
DO $$ BEGIN PERFORM zz.as_owner(); END $$;
SELECT zz.ok(EXISTS (SELECT 1 FROM storage.objects WHERE name = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4'),
             'T32 the frozen file is still there');
-- Deleted by the creator, withdraw not confirmed: still frozen.
UPDATE public.post_bookings SET removed_reason = 'creator' WHERE post_id = :P1;
DELETE FROM public.posts WHERE id = :P1;
SELECT zz.ok(public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4'),
             'T31 after the creator deleted the post the files stay frozen until settled');
SELECT zz.ok(public.frozen_booked_media(ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/loose.jpg', NULL])
               = ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4'],
             'T34 frozen_booked_media answers the queued paths that must stay');
UPDATE public.post_bookings SET files_released_at = now() WHERE post_id = :P1;
SELECT zz.ok(NOT public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4'), 'T31 released: no longer frozen');
UPDATE public.post_bookings SET files_released_at = NULL, removed_reason = 'moderation' WHERE post_id = :P1;
SELECT zz.ok(NOT public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4'),
             'T31 a moderator''s removal never freezes files (the takedown copies evidence first)');
UPDATE public.post_bookings SET removed_reason = 'child_safety' WHERE post_id = :P1;
SELECT zz.ok(NOT public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4'), 'T31 nor a child-safety removal');
ROLLBACK;

BEGIN;
DO $$ BEGIN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); EXECUTE 'SET LOCAL ROLE anon'; END $$;
SELECT zz.ok(zz.raises($q$SELECT public.is_booked_media('x')$q$) LIKE '42501%', 'T33 visitors can''t ask is_booked_media');
ROLLBACK;

-- 7. release_booked_files. -------------------------------------------------------------------------
BEGIN;
DELETE FROM public.storage_cleanup_queue;
SELECT pg_temp.reel(:P1, :A, :K1, 3) AS _ \gset
SELECT pg_temp.reel('00000000-0000-4000-8000-0000000000d2', :A, :K1, 3) AS _ \gset
SELECT pg_temp.reel('00000000-0000-4000-8000-0000000000d3', :A, :K1, 3) AS _ \gset
SELECT public.bind_booked_post(:P2, :A, :K2, 'SS-22222222', 'photo', NULL) AS _ \gset
SELECT public.bind_booked_post(:P4, :A, :K2, 'SS-22222222', 'video', NULL) AS _ \gset
UPDATE public.post_bookings SET removed_reason = 'creator'
 WHERE post_id IN (:P1, '00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d3', :P2, :P4);
DELETE FROM public.posts
 WHERE id IN (:P1, '00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000d3', :P2, :P4);
-- P1: withdrawn and confirmed. d2: confirmed, but SokoSauti still holds it as approved. d3: the withdraw
-- is not confirmed yet. P2: refunded, confirmed. P4: paid 31 days ago, never approved, confirmed.
UPDATE public.post_bookings SET notice_sent_at = now(), review_status = 'withdrawn' WHERE post_id = :P1;
UPDATE public.post_bookings SET notice_sent_at = now(), review_status = 'approved' WHERE post_id = '00000000-0000-4000-8000-0000000000d2';
UPDATE public.post_bookings SET review_status = 'withdrawn' WHERE post_id = '00000000-0000-4000-8000-0000000000d3';
UPDATE public.post_bookings SET notice_sent_at = now(), booking_state = 'refunded', review_status = 'pending_review' WHERE post_id = :P2;
UPDATE public.post_bookings SET notice_sent_at = now(), booking_state = 'paid', paid_at = now() - interval '31 days',
                                review_status = 'revision_requested' WHERE post_id = :P4;
SELECT zz.ok(public.release_booked_files(50) = 3, 'T35 three settled deliveries are released');
SELECT zz.ok((SELECT array_agg(post_id ORDER BY post_id) FROM public.post_bookings WHERE files_released_at IS NOT NULL)
               = ARRAY[:P1, :P2, :P4]::uuid[],
             'T35 withdrawn, refunded, and paid a month ago without approval; not approved, not unconfirmed');
SELECT zz.ok((SELECT count(*) FROM public.storage_cleanup_queue) = 6
             AND (SELECT bool_and(bucket_id = 'creator-media') FROM public.storage_cleanup_queue)
             AND EXISTS (SELECT 1 FROM public.storage_cleanup_queue WHERE path = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-b.jpg'),
             'T35 their files are queued for the cleanup worker (P1 two, P2 two slides, P4 two)');
SELECT zz.ok(public.release_booked_files(50) = 0, 'T36 a second call releases nothing more');
SELECT zz.ok(public.frozen_booked_media(ARRAY(SELECT path FROM public.storage_cleanup_queue))
               = ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4'],
             'T36 a queued file that another booked post still holds (d2, approved) is one the worker keeps');
UPDATE public.post_bookings SET notice_sent_at = now() WHERE post_id = '00000000-0000-4000-8000-0000000000d3';
UPDATE public.post_bookings SET removed_reason = 'moderation', review_status = 'withdrawn' WHERE post_id = '00000000-0000-4000-8000-0000000000d2';
SELECT public.release_booked_files(50) AS released \gset
SELECT zz.ok(:released = 1
             AND (SELECT files_released_at IS NULL FROM public.post_bookings WHERE post_id = '00000000-0000-4000-8000-0000000000d2'),
             'T37 once confirmed it is released; a moderator''s removal never is (the takedown owns its files)');
ROLLBACK;

-- 8. Nothing else changed. -----------------------------------------------------------------------
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.post_bookings), 'T40 every scenario above rolled back');
SELECT zz.ok((SELECT count(*) FROM public.posts) = 5, 'T40 the fixture''s five posts are as they were');
