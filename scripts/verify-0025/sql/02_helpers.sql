-- 0025's snapshot of what a run must not change (beside verify-0021's zz helpers): every posts row
-- without the four new columns, every post_bookings row, the cleanup queue, and the triggers,
-- policies and other constraints on posts.
CREATE OR REPLACE FUNCTION zz.take25(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT md5(concat_ws('|',
    (SELECT string_agg((to_jsonb(p) - 'media_width' - 'media_height' - 'duration_ms' - 'caption_edited_at')::text,
                       ',' ORDER BY p.id) FROM public.posts p),
    (SELECT string_agg(to_jsonb(b)::text, ',' ORDER BY b.post_id) FROM public.post_bookings b),
    (SELECT string_agg(bucket_id || ':' || path, ',' ORDER BY bucket_id, path) FROM public.storage_cleanup_queue),
    (SELECT string_agg(tgname || ':' || tgenabled::text, ',' ORDER BY tgname) FROM pg_trigger
      WHERE tgrelid = 'public.posts'::regclass AND NOT tgisinternal),
    (SELECT string_agg(policyname || ':' || cmd || ':' || COALESCE(qual, '') || ':' || COALESCE(with_check, ''),
                       ',' ORDER BY policyname) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'posts'),
    (SELECT string_agg(conname || ':' || pg_get_constraintdef(oid), ',' ORDER BY conname) FROM pg_constraint
      WHERE conrelid = 'public.posts'::regclass
        AND conname NOT IN ('posts_media_shape_check', 'posts_duration_check')),
    (SELECT string_agg(grantee || ':' || privilege_type, ',' ORDER BY grantee, privilege_type)
       FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = 'posts')))
    INTO d;
  INSERT INTO zz.snap VALUES (p_name, d) ON CONFLICT (name) DO UPDATE SET digest = EXCLUDED.digest;
  RETURN d;
END $$;

-- The four columns, as information_schema shows them: "name type nullable default".
CREATE OR REPLACE FUNCTION zz.cols25() RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(column_name || ' ' || data_type || ' ' || is_nullable || ' ' || COALESCE(column_default, '-'),
                             ', ' ORDER BY column_name), '')
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'posts'
     AND column_name IN ('media_width', 'media_height', 'duration_ms', 'caption_edited_at') $$;
