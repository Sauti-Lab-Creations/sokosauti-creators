-- Before 0021: no proof table, and a creator deletes any post of theirs, and any file, directly.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
SELECT zz.ok(to_regclass('public.post_bookings') IS NULL, 'P1 no post_bookings yet');
SELECT zz.ok(to_regprocedure('public.is_booked_media(text)') IS NULL, 'P1 no is_booked_media yet');
BEGIN;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
WITH d AS (DELETE FROM public.posts WHERE id = '00000000-0000-4000-8000-000000000002' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM d) = 1, 'P2 the creator deletes their own post with their own session');
DO $$ BEGIN PERFORM set_config('storage.allow_delete_query', 'true', true); END $$;
WITH d AS (DELETE FROM storage.objects WHERE name = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-a.jpg' RETURNING 1)
SELECT zz.ok((SELECT count(*) FROM d) = 1, 'P3 and any of their files');
ROLLBACK;
