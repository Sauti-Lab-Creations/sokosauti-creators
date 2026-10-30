-- The columns 0021 reads and writes, as production has them (src/integrations/supabase/types.ts is
-- generated from the live schema; posts.location is 0020's and not applied). The build from the
-- repo's migrations must match them before 0021 is applied, or this stops.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE expected (tbl text, col text, nullable boolean);
INSERT INTO expected VALUES
  ('posts', 'caption', true), ('posts', 'category', true), ('posts', 'collab_brand', true),
  ('posts', 'cover_url', false), ('posts', 'created_at', false), ('posts', 'creator_id', false),
  ('posts', 'id', false), ('posts', 'industry', true), ('posts', 'is_hd', false),
  ('posts', 'media_url', true), ('posts', 'slides', false), ('posts', 'title', false),
  ('posts', 'trailer_url', true), ('posts', 'type', false), ('posts', 'video_normalized', false),
  ('posts', 'views', false), ('posts', 'watch_completions', false), ('posts', 'watch_ms', false),
  ('posts', 'watch_sessions', false), ('posts', 'watch_skips', false),
  ('storage_cleanup_queue', 'attempts', false), ('storage_cleanup_queue', 'bucket_id', false),
  ('storage_cleanup_queue', 'id', false), ('storage_cleanup_queue', 'last_error', true),
  ('storage_cleanup_queue', 'next_attempt_at', false), ('storage_cleanup_queue', 'path', false),
  ('storage_cleanup_queue', 'queued_at', false),
  ('account_suspensions', 'created_at', false), ('account_suspensions', 'reason', false),
  ('account_suspensions', 'report_id', true), ('account_suspensions', 'suspended_by', true),
  ('account_suspensions', 'user_id', false);

SELECT zz.ok(NOT EXISTS (
  (SELECT tbl, col, nullable FROM expected)
  EXCEPT
  (SELECT table_name::text, column_name::text, is_nullable = 'YES' FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('posts', 'storage_cleanup_queue', 'account_suspensions'))),
  'P0 every production column of posts, storage_cleanup_queue and account_suspensions, with its nullability');
SELECT zz.ok(NOT EXISTS (
  (SELECT table_name::text, column_name::text FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('posts', 'storage_cleanup_queue', 'account_suspensions'))
  EXCEPT
  (SELECT tbl, col FROM expected)),
  'P0 and no other column (posts.location is not there: 0020 is not applied)');
SELECT zz.ok((SELECT data_type FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'posts' AND column_name = 'slides') = 'ARRAY',
             'P0 posts.slides is text[]');
SELECT zz.ok(EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'storage_cleanup_queue_bucket_id_check'
                      AND pg_get_constraintdef(oid) LIKE '%creator-media%'),
             'P0 storage_cleanup_queue takes creator-media (0016)');
SELECT zz.ok((SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.posts'::regclass AND NOT tgisinternal
               AND tgname IN ('reject_suspended_author', 'reject_suspended_delete')) = 2,
             'P0 the 0018 and 0019 suspension triggers on posts');
SELECT zz.ok(EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                      AND policyname = 'suspended_no_delete' AND permissive = 'RESTRICTIVE'),
             'P0 the 0019 restrictive storage policy');
