-- 0025 needs none of 0020 to 0024: it applies on production's base (drizzle 0000 to 0019) alone.
-- Rolled back, so 0021, 0023 and 0026 are applied after it as production has them. Run with
-- -v sqlfile=<path to 0025>.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
SELECT zz.ok(to_regclass('public.post_bookings') IS NULL, 'A0 the base has no 0021 (post_bookings)');
BEGIN;
\i :sqlfile
SELECT zz.ok(zz.cols25() = 'caption_edited_at timestamp with time zone YES -, duration_ms integer YES -, media_height integer YES -, media_width integer YES -',
             'A1 0025 applies on drizzle 0000..0019 alone: four nullable columns, no defaults');
SELECT zz.ok((SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.posts'::regclass AND convalidated
               AND conname IN ('posts_media_shape_check', 'posts_duration_check')) = 2,
             'A1 and both CHECKs, validated');
ROLLBACK;
SELECT zz.ok(zz.cols25() = '', 'A1 rolled back: the base is as it was');
