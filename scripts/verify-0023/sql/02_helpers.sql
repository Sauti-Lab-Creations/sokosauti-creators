-- 0023's snapshot of the rows a re-run must not change (beside verify-0021's zz helpers).
CREATE OR REPLACE FUNCTION zz.take23(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT md5(concat_ws('|',
    (SELECT string_agg(to_jsonb(c)::text, ',' ORDER BY c.asset_id) FROM public.brand_ad_copies c),
    (SELECT string_agg(to_jsonb(b)::text, ',' ORDER BY b.post_id) FROM public.post_bookings b),
    (SELECT string_agg(bucket_id || ':' || path, ',' ORDER BY bucket_id, path) FROM public.storage_cleanup_queue),
    (SELECT string_agg(id || ':' || public::text || ':' || COALESCE(file_size_limit::text, ''), ',' ORDER BY id)
       FROM storage.buckets)))
    INTO d;
  INSERT INTO zz.snap VALUES (p_name, d) ON CONFLICT (name) DO UPDATE SET digest = EXCLUDED.digest;
  RETURN d;
END $$;
