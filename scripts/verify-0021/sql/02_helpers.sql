-- Assertion helpers for the verify scripts, in their own schema (never in public).
CREATE SCHEMA IF NOT EXISTS zz;
GRANT USAGE ON SCHEMA zz TO PUBLIC;

-- Raises when the check fails; prints "ok <label>" when it passes.
CREATE OR REPLACE FUNCTION zz.ok(cond boolean, label text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', label; END IF;
  RETURN 'ok   ' || label;
END $$;
GRANT EXECUTE ON FUNCTION zz.ok(boolean, text) TO PUBLIC;

-- The SQLSTATE and message a statement raises, or 'none'.
CREATE OR REPLACE FUNCTION zz.raises(stmt text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RETURN 'none';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE || ' ' || SQLERRM;
END $$;
GRANT EXECUTE ON FUNCTION zz.raises(text) TO PUBLIC;

-- Acts as a signed-in user (PostgREST's claims) or as the service role, for the rest of the transaction.
CREATE OR REPLACE FUNCTION zz.as_user(uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', uid::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
END $$;
CREATE OR REPLACE FUNCTION zz.as_service() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';
END $$;
GRANT EXECUTE ON FUNCTION zz.as_user(uuid), zz.as_service() TO PUBLIC;

-- Snapshots of the rows a re-run must not change.
CREATE TABLE IF NOT EXISTS zz.snap (name text PRIMARY KEY, digest text NOT NULL);
CREATE OR REPLACE FUNCTION zz.take(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT md5(concat_ws('|',
    (SELECT string_agg(to_jsonb(b)::text, ',' ORDER BY b.post_id) FROM public.post_bookings b),
    (SELECT string_agg(to_jsonb(p)::text, ',' ORDER BY p.id) FROM public.posts p),
    (SELECT string_agg(bucket_id || ':' || path, ',' ORDER BY bucket_id, path) FROM public.storage_cleanup_queue)))
    INTO d;
  INSERT INTO zz.snap VALUES (p_name, d) ON CONFLICT (name) DO UPDATE SET digest = EXCLUDED.digest;
  RETURN d;
END $$;
CREATE OR REPLACE FUNCTION zz.same(a text, b text) RETURNS boolean LANGUAGE sql AS $$
  SELECT (SELECT digest FROM zz.snap WHERE name = a) = (SELECT digest FROM zz.snap WHERE name = b) $$;
-- Back to the migration owner with no claims (auth.uid() is NULL again).
CREATE OR REPLACE FUNCTION zz.as_owner() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'RESET ROLE';
END $$;
GRANT EXECUTE ON FUNCTION zz.as_owner() TO PUBLIC;
