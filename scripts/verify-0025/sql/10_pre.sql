-- Before 0025 (0021 and 0023 applied, as production has them): none of the columns or CHECKs.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
SELECT zz.ok(to_regclass('public.post_bookings') IS NOT NULL AND to_regclass('public.brand_ad_copies') IS NOT NULL,
             'P1 0021 and 0023 are applied');
SELECT zz.ok(zz.cols25() = '', 'P1 posts has none of media_width, media_height, duration_ms, caption_edited_at');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.posts'::regclass
                          AND conname IN ('posts_media_shape_check', 'posts_duration_check')),
             'P1 and neither CHECK');
SELECT zz.ok((SELECT count(*) FROM public.posts) >= 5, 'P1 verify-0021''s posts are there');
