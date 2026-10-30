-- Before 0023: no copies, the queue takes creator-media only, and an approved post the creator
-- deleted keeps its files frozen (0021's release step waits for the brand's copy).
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
SELECT zz.ok(to_regclass('public.brand_ad_copies') IS NULL AND to_regclass('public.sync_request_log') IS NULL,
             'P1 no brand_ad_copies or sync_request_log yet');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'brand-ads'), 'P1 no brand-ads bucket yet');
SELECT zz.ok(zz.raises($q$INSERT INTO public.storage_cleanup_queue (bucket_id, path) VALUES ('brand-ads', 'x/y/z.jpg')$q$)
             LIKE '23514 %', 'P2 the queue refuses brand-ads (0016 CHECK)');
BEGIN;
SELECT zz.ok(public.release_booked_files(50) = 1, 'P3 0021 releases the withdrawn post (P9) only');
SELECT zz.ok((SELECT files_released_at IS NULL FROM public.post_bookings WHERE post_id = '00000000-0000-4000-8000-000000000008'),
             'P3 and keeps the approved deleted carousel (P8) frozen');
SELECT zz.ok(public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg'), 'P3 its files are frozen');
ROLLBACK;
