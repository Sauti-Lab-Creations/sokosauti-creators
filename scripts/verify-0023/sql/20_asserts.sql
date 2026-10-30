-- After 0023. Every scenario runs in a transaction that is rolled back, so the file can run again
-- after a second apply and give the same answers.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
\set A '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'''
\set B '''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'''
\set K1 '''11111111-1111-4111-8111-111111111111'''
\set P7 '''00000000-0000-4000-8000-000000000007'''
\set P8 '''00000000-0000-4000-8000-000000000008'''
\set D7 '''d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7'''
\set D8 '''d8d8d8d8-d8d8-4d8d-8d8d-d8d8d8d8d8d8'''
\set C1 '''c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1'''
\set C2 '''c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2'''
\set E7 '''e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7'''
\set E8 '''e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8'''
\set E9 '''e9e9e9e9-e9e9-4e9e-8e9e-e9e9e9e9e9e9'''

-- asset.save's plan for P7 (cover and video), as src/lib/brand-ads.server.ts builds it.
CREATE OR REPLACE FUNCTION pg_temp.plan7(p_asset uuid, p_brand text, p_tag text DEFAULT 'h1') RETURNS jsonb
LANGUAGE sql AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('role', 'cover', 'index', 0, 'path', p_brand || '/' || p_asset || '/cover-0-c0.jpg',
                       'source', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7-cover.jpg'),
    jsonb_build_object('role', 'media', 'index', 0, 'path', p_brand || '/' || p_asset || '/media-0-' || p_tag || '.mp4',
                       'source', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7.mp4')) $$;
CREATE OR REPLACE FUNCTION pg_temp.start7(p_asset uuid, p_tag text DEFAULT 'h1',
                                          p_deliverable uuid DEFAULT 'd7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7',
                                          p_brand text DEFAULT 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1')
RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.start_brand_ad_copy(p_asset, p_brand, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
           '11111111-1111-4111-8111-111111111111', p_deliverable, '00000000-0000-4000-8000-000000000007',
           'video', pg_temp.plan7(p_asset, p_brand, p_tag),
           ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7.mp4']) $$;
-- P8's copy (the carousel the creator deleted after approval), in a given state.
CREATE OR REPLACE FUNCTION pg_temp.copy8(p_status text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id, booking_id, deliverable_id,
                                      source_post_id, media_kind, files, source_paths, status, purged_reason, purged_at)
  VALUES ('e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111',
          'd8d8d8d8-d8d8-4d8d-8d8d-d8d8d8d8d8d8', '00000000-0000-4000-8000-000000000008', 'carousel',
          CASE WHEN p_status = 'purged' THEN '[]'::jsonb ELSE jsonb_build_array(
            jsonb_build_object('role', 'slide', 'index', 0,
              'path', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1/e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8/slide-0-a.jpg',
              'source', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg')) END,
          ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg'], p_status,
          CASE WHEN p_status = 'purged' THEN 'brand_deleted' END, CASE WHEN p_status = 'purged' THEN now() END) $$;
CREATE OR REPLACE FUNCTION pg_temp.queued(p_bucket text, p_path text) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.storage_cleanup_queue WHERE bucket_id = p_bucket AND path = p_path) $$;

-- 1. The bucket and its reach. -----------------------------------------------------------------------
SELECT zz.ok((SELECT NOT public AND file_size_limit = 524288000 FROM storage.buckets WHERE id = 'brand-ads'),
             'T1 brand-ads is a private bucket with the 500 MB limit');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                          AND (COALESCE(qual, '') LIKE '%brand-ads%' OR COALESCE(with_check, '') LIKE '%brand-ads%')),
             'T1 no storage policy names it');
BEGIN;
INSERT INTO storage.objects (bucket_id, name) VALUES ('brand-ads', :C1 || '/' || :E7 || '/cover-0-c0.jpg');
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'brand-ads') = 0,
             'T1 a signed-in creator lists none of its objects');
SELECT zz.ok(zz.raises($q$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('brand-ads',
               'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/x.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$) LIKE '42501 %',
             'T1 nor uploads into it, even in their own folder');
DO $$ BEGIN PERFORM set_config('storage.allow_delete_query', 'true', true); END $$;
WITH d AS (DELETE FROM storage.objects WHERE bucket_id = 'brand-ads' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM d) = 0, 'T1 nor deletes from it');
DO $$ BEGIN PERFORM zz.as_owner(); EXECUTE 'SET LOCAL ROLE anon'; END $$;
SELECT zz.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'brand-ads') = 0, 'T1 visitors see nothing');
DO $$ BEGIN PERFORM zz.as_service(); END $$;
SELECT zz.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'brand-ads') = 1, 'T1 the service role does');
ROLLBACK;

-- 2. The tables, the functions and their grants. -----------------------------------------------------
SELECT zz.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.brand_ad_copies'::regclass)
             AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.sync_request_log'::regclass),
             'T2 brand_ad_copies and sync_request_log have RLS on');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename IN ('brand_ad_copies', 'sync_request_log')),
             'T2 and no policy at all');
SELECT zz.ok(NOT has_table_privilege(r, t, p), 'T2 ' || r || ' has no ' || p || ' on ' || t)
  FROM unnest(ARRAY['anon', 'authenticated']) r,
       unnest(ARRAY['public.brand_ad_copies', 'public.sync_request_log']) t,
       unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
SELECT zz.ok(has_table_privilege('service_role', t, 'SELECT') AND has_table_privilege('service_role', t, 'INSERT')
             AND has_table_privilege('service_role', t, 'UPDATE') AND has_table_privilege('service_role', t, 'DELETE'),
             'T2 the service role reads and writes ' || t)
  FROM unnest(ARRAY['public.brand_ad_copies', 'public.sync_request_log']) t;
SELECT zz.ok(p.prosecdef AND array_to_string(p.proconfig, ',') LIKE '%search_path=public, pg_temp%',
             'T2 ' || p.oid::regprocedure || ' is SECURITY DEFINER with a fixed search path')
  FROM pg_proc p
 WHERE p.oid IN ('public.start_brand_ad_copy(uuid, text, uuid, uuid, uuid, uuid, text, jsonb, text[])'::regprocedure,
                 'public.finish_brand_ad_copy(uuid, jsonb)'::regprocedure, 'public.fail_brand_ad_copy(uuid, text)'::regprocedure,
                 'public.purge_brand_ad_copy(uuid, text, text, boolean, uuid)'::regprocedure,
                 'public.brand_ad_paths_in_use(text[])'::regprocedure, 'public.queue_deleted_brand_ad_copy()'::regprocedure,
                 'public.stamp_brand_ad_creator_deleted()'::regprocedure, 'public.release_booked_files(integer)'::regprocedure);
SELECT zz.ok(NOT has_function_privilege(r, f, 'EXECUTE') AND has_function_privilege('service_role', f, 'EXECUTE'),
             'T2 only the service role runs ' || f || ' (not ' || r || ')')
  FROM unnest(ARRAY['anon', 'authenticated']) r,
       unnest(ARRAY['public.start_brand_ad_copy(uuid, text, uuid, uuid, uuid, uuid, text, jsonb, text[])',
                    'public.finish_brand_ad_copy(uuid, jsonb)', 'public.fail_brand_ad_copy(uuid, text)',
                    'public.purge_brand_ad_copy(uuid, text, text, boolean, uuid)',
                    'public.brand_ad_paths_in_use(text[])', 'public.release_booked_files(integer)']) f;
SELECT zz.ok(NOT has_function_privilege(r, f, 'EXECUTE'), 'T2 nobody calls the trigger function ' || f || ' (' || r || ')')
  FROM unnest(ARRAY['anon', 'authenticated']) r,
       unnest(ARRAY['public.queue_deleted_brand_ad_copy()', 'public.stamp_brand_ad_creator_deleted()']) f;
BEGIN;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises($q$SELECT public.purge_brand_ad_copy('e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7', 'admin')$q$) LIKE '42501 %',
             'T2 a signed-in creator can''t purge a copy');
SELECT zz.ok(zz.raises($q$SELECT * FROM public.brand_ad_copies$q$) LIKE '42501 %', 'T2 nor read the table');
ROLLBACK;

-- 3. Constraints. -------------------------------------------------------------------------------------
SELECT zz.ok(zz.raises(format($q$INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id,
               booking_id, deliverable_id, media_kind, source_paths) VALUES (%L, 'c1/../x', %L, %L, %L, 'image', ARRAY['a'])$q$,
               :E9, :A, :K1, :D7)) LIKE '23514 %', 'T3 a brand id that is not a plain folder name is refused');
SELECT zz.ok(zz.raises(format($q$INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id,
               booking_id, deliverable_id, media_kind, source_paths, status) VALUES (%L, %L, %L, %L, %L, 'image', ARRAY['a'], 'purged')$q$,
               :E9, :C1, :A, :K1, :D7)) LIKE '23514 %', 'T3 a purged copy needs its time and reason');
SELECT zz.ok(zz.raises(format($q$INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id,
               booking_id, deliverable_id, media_kind, source_paths) VALUES (%L, %L, NULL, %L, %L, 'image', ARRAY['a'])$q$,
               :E9, :C1, :K1, :D7)) LIKE '23514 %', 'T3 a copy without a creator needs the deletion time');
SELECT zz.ok(zz.raises(format($q$INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id,
               booking_id, deliverable_id, media_kind, source_paths) VALUES (%L, %L, '99999999-9999-4999-8999-999999999999', %L, %L, 'image', ARRAY['a'])$q$,
               :E9, :C1, :K1, :D7)) LIKE '23503 %', 'T3 the creator is a profile here');
SELECT zz.ok(zz.raises(format($q$INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id,
               booking_id, deliverable_id, media_kind, source_paths) VALUES (%L, %L, %L, %L, %L, 'gif', ARRAY['a'])$q$,
               :E9, :C1, :A, :K1, :D7)) LIKE '23514 %', 'T3 media kind is image, carousel or video');
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT zz.ok(zz.raises(format($q$INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id,
               booking_id, deliverable_id, media_kind, source_paths) VALUES (%L, %L, %L, %L, %L, 'image', ARRAY['a'])$q$,
               :E9, :C1, :A, :K1, :D7)) LIKE '23505 %', 'T3 one live copy per delivery');
SELECT public.purge_brand_ad_copy(:E7, 'brand_deleted') AS _ \gset
SELECT zz.ok(zz.raises(format($q$INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id,
               booking_id, deliverable_id, media_kind, source_paths) VALUES (%L, %L, %L, %L, %L, 'image', ARRAY['a'])$q$,
               :E9, :C1, :A, :K1, :D7)) = 'none', 'T3 a purged one stays beside a later copy');
ROLLBACK;

-- 4. Starting a copy (asset.save). --------------------------------------------------------------------
BEGIN;
SELECT zz.ok(pg_temp.start7(:E7) ->> 'status' = 'copying', 'T4 a new copy starts copying');
SELECT zz.ok((SELECT status = 'copying' AND copy_attempts = 1 AND media_kind = 'video' AND creator_id = :A
                     AND files = pg_temp.plan7(:E7, :C1) AND source_post_id = :P7
                FROM public.brand_ad_copies WHERE asset_id = :E7), 'T4 with its plan, kind, creator and post');
SELECT pg_temp.start7(:E7) ->> 'status' AS again \gset
SELECT zz.ok(:'again' = 'copying'
             AND (SELECT copy_attempts FROM public.brand_ad_copies WHERE asset_id = :E7) = 2
             AND NOT EXISTS (SELECT 1 FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads'),
             'T4 the same plan again is one more attempt and queues nothing');
SELECT pg_temp.start7(:E7, 'h2') ->> 'status' AS replanned \gset
SELECT zz.ok(:'replanned' = 'copying'
             AND pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/media-0-h1.mp4')
             AND NOT pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/cover-0-c0.jpg'),
             'T4 a new plan (the normaliser swapped the video) queues the stale destination only');
SELECT zz.ok(pg_temp.start7(:E7, 'h2', :D8) ->> 'status' = 'conflict', 'T4 the same asset id for another delivery is a conflict');
SELECT zz.ok(pg_temp.start7(:E7, 'h2', :D7, :C2) ->> 'status' = 'conflict', 'T4 and for another brand');
SELECT zz.ok(pg_temp.start7(:E9) ->> 'status' = 'conflict', 'T4 another asset id for a delivery with a live copy is a conflict');
SELECT zz.ok(public.finish_brand_ad_copy(:E7, pg_temp.plan7(:E7, :C1, 'h2')) = 'ready', 'T4 (finished)');
SELECT pg_temp.start7(:E7, 'h3') ->> 'status' AS asked \gset
SELECT zz.ok(:'asked' = 'ready'
             AND (SELECT files FROM public.brand_ad_copies WHERE asset_id = :E7) = pg_temp.plan7(:E7, :C1, 'h2'),
             'T4 a ready copy answers as it is: no new plan, no new attempt');
SELECT public.purge_brand_ad_copy(:E7, 'moderation', 'moderation', true) AS _ \gset
SELECT zz.ok(pg_temp.start7(:E7) = '{"status": "purged", "reason": "moderation"}'::jsonb,
             'T4 a purged copy is never brought back, and says why it went');
SELECT zz.ok(pg_temp.start7(:E9) ->> 'status' = 'copying', 'T4 a new asset for that delivery may start');
ROLLBACK;
SELECT zz.ok(zz.raises(format($q$SELECT public.start_brand_ad_copy(%L, %L, %L, %L, %L, NULL, 'video', %L, ARRAY['x'])$q$,
               :E7, :C1, :A, :K1, :D7, jsonb_build_array(jsonb_build_object('role', 'media', 'index', 0,
               'path', 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2/e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7/media-0.mp4', 'source', 'x'))))
             LIKE '22023 invalid_copy_plan%', 'T4 a destination in another brand''s folder is refused');
SELECT zz.ok(zz.raises(format($q$SELECT public.start_brand_ad_copy(%L, %L, %L, %L, %L, NULL, 'video', %L, ARRAY['x'])$q$,
               :E7, :C1, :A, :K1, :D7, jsonb_build_array(jsonb_build_object('role', 'media', 'index', 0,
               'path', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1/e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7/../x.mp4', 'source', 'x'))))
             LIKE '22023 invalid_copy_plan%', 'T4 a ".." in a destination is refused');
SELECT zz.ok(zz.raises(format($q$SELECT public.start_brand_ad_copy(%L, %L, %L, %L, %L, NULL, 'video', %L, ARRAY['x'])$q$,
               :E7, :C1, :A, :K1, :D7, jsonb_build_array(jsonb_build_object('role', 'poster', 'index', 0,
               'path', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1/e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7/p.jpg', 'source', 'x'))))
             LIKE '22023 invalid_copy_plan%', 'T4 a role other than cover, media, trailer or slide is refused');
SELECT zz.ok(zz.raises(format($q$SELECT public.start_brand_ad_copy(%L, %L, %L, %L, %L, NULL, 'video', '[]', ARRAY['x'])$q$,
               :E7, :C1, :A, :K1, :D7)) LIKE '22023 invalid_copy_plan%', 'T4 an empty plan is refused');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.brand_ad_copies), 'T4 and nothing was written by the refusals');

-- 5. Finishing and failing. ---------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT zz.ok(public.finish_brand_ad_copy(:E7, pg_temp.plan7(:E7, :C1, 'old')) = 'copying',
             'T5 a stale plan''s finish leaves the newer plan copying');
SELECT public.finish_brand_ad_copy(:E7, pg_temp.plan7(:E7, :C1)) AS finished \gset
SELECT zz.ok(:'finished' = 'ready'
             AND (SELECT status FROM public.brand_ad_copies WHERE asset_id = :E7) = 'ready', 'T5 its own plan makes it ready');
SELECT zz.ok(public.finish_brand_ad_copy(:E9, '[]') = 'absent', 'T5 an unknown asset is absent');
SELECT zz.ok(public.fail_brand_ad_copy(:E7, 'files_gone') = 'ready', 'T5 a ready copy never fails afterwards');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT public.purge_brand_ad_copy(:E7, 'refunded') AS _ \gset
DELETE FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads';
SELECT public.finish_brand_ad_copy(:E7, pg_temp.plan7(:E7, :C1)
         || jsonb_build_array(jsonb_build_object('path', 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2/elsewhere.jpg'))) AS finished \gset
SELECT zz.ok(:'finished' = 'purged'
             AND pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/media-0-h1.mp4')
             AND pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/cover-0-c0.jpg')
             AND NOT pg_temp.queued('brand-ads', 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2/elsewhere.jpg'),
             'T5 files copied after a purge are queued, only from the copy''s own folder');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT public.fail_brand_ad_copy(:E7, 'files_gone: ' || repeat('x', 400)) AS failed \gset
SELECT zz.ok(:'failed' = 'failed', 'T5 a gone source fails the copy');
SELECT zz.ok((SELECT files = '[]'::jsonb AND char_length(last_error) = 300 FROM public.brand_ad_copies WHERE asset_id = :E7)
             AND pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/media-0-h1.mp4'),
             'T5 keeping nothing: what was copied is queued');
SELECT pg_temp.start7(:E7) ->> 'status' AS again \gset
SELECT zz.ok(:'again' = 'copying'
             AND (SELECT copy_attempts FROM public.brand_ad_copies WHERE asset_id = :E7) = 2,
             'T5 a failed copy may be planned again');
ROLLBACK;

-- 6. Purging. -----------------------------------------------------------------------------------------
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT public.finish_brand_ad_copy(:E7, pg_temp.plan7(:E7, :C1)) AS _ \gset
SELECT cardinality(public.purge_brand_ad_copy(:E7, 'brand_deleted')) AS n \gset
SELECT zz.ok(:n = 2, 'T6 a purge answers the copy''s two files');
SELECT zz.ok((SELECT status = 'purged' AND purged_reason = 'brand_deleted' AND purged_at IS NOT NULL
                     AND files = '[]'::jsonb AND notice_reason IS NULL
                FROM public.brand_ad_copies WHERE asset_id = :E7)
             AND pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/media-0-h1.mp4')
             AND pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/cover-0-c0.jpg'),
             'T6 queues them and keeps the row as history');
SELECT cardinality(public.purge_brand_ad_copy(:E7, 'admin')) AS n \gset
SELECT zz.ok(:n = 0
             AND (SELECT purged_reason FROM public.brand_ad_copies WHERE asset_id = :E7) = 'brand_deleted',
             'T6 a second purge changes nothing (the first reason stays)');
SELECT zz.ok(cardinality(public.purge_brand_ad_copy(:E9, 'admin')) = 0, 'T6 an unknown asset purges nothing');
SELECT zz.ok((SELECT bool_and(next_attempt_at <= now()) FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads'),
             'T6 a ready copy''s files are due at once');
ROLLBACK;
-- LATE_COPY: a copy purged while still copying (asset.save stopped waiting; its storage.copy goes on).
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
INSERT INTO public.storage_cleanup_queue (bucket_id, path, next_attempt_at)
VALUES ('brand-ads', :C1 || '/' || :E7 || '/cover-0-c0.jpg', now() - interval '1 minute');
SELECT cardinality(public.purge_brand_ad_copy(:E7, 'refunded')) AS n \gset
SELECT zz.ok(:n = 2
             AND (SELECT count(*) FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads'
                     AND next_attempt_at >= now() + interval '59 minutes') = 2,
             'T6 a copy purged while copying has its files queued an hour on (even one queued before), for a copy that lands late');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT public.fail_brand_ad_copy(:E7, 'files_gone') AS _ \gset
SELECT zz.ok((SELECT count(*) FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads'
                 AND next_attempt_at >= now() + interval '59 minutes') = 2,
             'T6 so has a failed one''s');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT pg_temp.start7(:E7, 'h2') AS _ \gset
SELECT zz.ok((SELECT count(*) FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads'
                 AND next_attempt_at >= now() + interval '59 minutes') = 1,
             'T6 and a re-planned one''s stale destination');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
UPDATE public.brand_ad_copies SET hold_until = now() + interval '90 days' WHERE asset_id = :E7;
SELECT zz.ok(zz.raises(format('SELECT public.purge_brand_ad_copy(%L, %L)', :E7, 'brand_deleted')) LIKE '55006 held_for_report%',
             'T6 a report hold refuses the brand''s purge');
SELECT zz.ok(zz.raises(format('SELECT public.purge_brand_ad_copy(%L, %L)', :E7, 'unknown_to_sokosauti')) LIKE '55006 %',
             'T6 and the reconcile''s');
SELECT cardinality(public.purge_brand_ad_copy(:E7, 'child_safety', 'child_safety', true,
                                             '12121212-1212-4121-8121-121212121212')) AS n \gset
SELECT zz.ok(:n = 2
             AND (SELECT purged_reason = 'child_safety' AND notice_reason = 'child_safety' AND hold_until IS NULL
                         AND notice_report_id = '12121212-1212-4121-8121-121212121212' AND notice_sent_at IS NULL
                    FROM public.brand_ad_copies WHERE asset_id = :E7),
             'T6 a moderator''s purge goes through, clears the hold and goes on the asset.blocked outbox');
ROLLBACK;
SELECT zz.ok(zz.raises(format('SELECT public.purge_brand_ad_copy(%L, %L)', :E7, 'because')) LIKE '22023 bad_reason%',
             'T6 an unknown reason is refused');
SELECT zz.ok(zz.raises(format('SELECT public.purge_brand_ad_copy(%L, %L, %L)', :E7, 'admin', 'brand_deleted')) LIKE '22023 bad_reason%',
             'T6 a notice is only moderation, child_safety or creator_suspended');

-- 7. The queue and the cleanup worker's in-use check. --------------------------------------------------
BEGIN;
SELECT zz.ok(zz.raises($q$INSERT INTO public.storage_cleanup_queue (bucket_id, path) VALUES ('brand-ads', 'c1/e7/x.jpg')$q$) = 'none',
             'T7 the queue takes brand-ads');
SELECT zz.ok(zz.raises($q$INSERT INTO public.storage_cleanup_queue (bucket_id, path) VALUES ('safety-evidence', 'r/x.jpg')$q$) LIKE '23514 %',
             'T7 and still refuses any other bucket');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT pg_temp.copy8('purged') AS _ \gset
SELECT zz.ok(public.brand_ad_paths_in_use(ARRAY[:C1 || '/' || :E7 || '/media-0-h1.mp4',
                                                :C1 || '/' || :E8 || '/slide-0-a.jpg',
                                                :C2 || '/' || :E7 || '/media-0-h1.mp4', 'nowhere'])
             = ARRAY[:C1 || '/' || :E7 || '/media-0-h1.mp4'],
             'T7 in use: a live copy''s file; not a purged copy''s, another brand''s folder or an unknown path');
SELECT zz.ok(public.brand_ad_paths_in_use(NULL) = '{}', 'T7 nothing asked, nothing in use');
ROLLBACK;

-- 8. O2: the creator deletes their account. ------------------------------------------------------------
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
SELECT public.finish_brand_ad_copy(:E7, pg_temp.plan7(:E7, :C1)) AS _ \gset
SELECT public.delete_creator_account_data(:A) ->> 'ok' AS deleted \gset
SELECT zz.ok(:'deleted' = 'true' AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = :A),
             'T8 account deletion (0016) runs through');
SELECT zz.ok((SELECT status = 'ready' AND creator_id IS NULL AND creator_deleted_at IS NOT NULL
                     AND files = pg_temp.plan7(:E7, :C1)
                FROM public.brand_ad_copies WHERE asset_id = :E7),
             'T8 the brand''s copy stays (ads already running finish), its creator gone and the time stamped');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.storage_cleanup_queue WHERE bucket_id = 'brand-ads')
             AND pg_temp.queued('creator-media', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7.mp4'),
             'T8 the account''s own files are queued, the copy''s are not');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.post_bookings WHERE creator_id = :A), 'T8 the booked posts'' rows go with the profile');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
DELETE FROM auth.users WHERE id = :A;
SELECT zz.ok((SELECT creator_id IS NULL AND creator_deleted_at IS NOT NULL AND status = 'copying'
                FROM public.brand_ad_copies WHERE asset_id = :E7),
             'T8 deleting the auth user (the profile''s cascade) does the same');
ROLLBACK;
BEGIN;
SELECT pg_temp.start7(:E7) AS _ \gset
UPDATE public.brand_ad_copies SET copy_attempts = 5 WHERE asset_id = :E7;
SELECT zz.ok((SELECT creator_deleted_at IS NULL FROM public.brand_ad_copies WHERE asset_id = :E7),
             'T8 any other update stamps nothing');
DELETE FROM public.brand_ad_copies WHERE asset_id = :E7;
SELECT zz.ok(pg_temp.queued('brand-ads', :C1 || '/' || :E7 || '/media-0-h1.mp4'),
             'T8 a row deleted by hand still has its files queued');
ROLLBACK;

-- 9. Releasing an approved post the creator deleted (AD-SPEC 4.5 step 3). -------------------------------
BEGIN;
SELECT public.release_booked_files(50) AS n \gset
SELECT zz.ok(:n = 1
             AND (SELECT files_released_at IS NOT NULL FROM public.post_bookings WHERE post_id = '00000000-0000-4000-8000-000000000009')
             AND (SELECT files_released_at IS NULL FROM public.post_bookings WHERE post_id = :P8),
             'T9 with no copy: the withdrawn post is released as before, the approved one stays frozen');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy8('copying') AS _ \gset
SELECT public.release_booked_files(50) AS _ \gset
SELECT zz.ok((SELECT files_released_at IS NULL FROM public.post_bookings WHERE post_id = :P8)
             AND public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg'),
             'T9 while the brand''s copy is being made: still frozen');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy8('failed') AS _ \gset
SELECT public.release_booked_files(50) AS _ \gset
SELECT zz.ok((SELECT files_released_at IS NULL FROM public.post_bookings WHERE post_id = :P8), 'T9 a failed copy keeps it frozen too');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy8('ready') AS _ \gset
SELECT public.release_booked_files(50) AS n \gset
SELECT zz.ok(:n = 2
             AND (SELECT files_released_at IS NOT NULL FROM public.post_bookings WHERE post_id = :P8)
             AND pg_temp.queued('creator-media', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg')
             AND pg_temp.queued('creator-media', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-b.jpg')
             AND NOT public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg'),
             'T9 once the brand''s copy is ready: released, its files queued, no longer frozen');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy8('purged') AS _ \gset
SELECT zz.ok(public.release_booked_files(50) = 2, 'T9 a purged copy (the brand let it go) releases it too');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy8('ready') AS _ \gset
UPDATE public.post_bookings SET removed_reason = 'moderation' WHERE post_id = :P8;
SELECT public.release_booked_files(50) AS n \gset
SELECT zz.ok(:n = 1
             AND NOT pg_temp.queued('creator-media', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg'),
             'T9 a moderator''s removal is still never queued here');
ROLLBACK;

-- 10. sync_request_log. ---------------------------------------------------------------------------------
BEGIN;
INSERT INTO public.sync_request_log (request_id, route) VALUES ('13131313-1313-4131-8131-131313131313', '/api/public/sokosauti/ads');
SELECT zz.ok(zz.raises($q$INSERT INTO public.sync_request_log (request_id, route)
               VALUES ('13131313-1313-4131-8131-131313131313', '/api/public/sokosauti/ads')$q$) LIKE '23505 %',
             'T10 a request id is taken once (409 replayed)');
SELECT zz.ok(zz.raises($q$INSERT INTO public.sync_request_log (request_id, route) VALUES (gen_random_uuid(), repeat('x', 81))$q$)
             LIKE '23514 %', 'T10 the route is at most 80 characters');
ROLLBACK;
