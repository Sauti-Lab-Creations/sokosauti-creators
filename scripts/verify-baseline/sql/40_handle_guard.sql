-- Part D of run.sh: public.protect_brand_profile_handle, asked as the Data API asks it.
-- Run twice: with -v phase=old on the baseline's function, then with -v phase=new after
-- supabase/migrations/20261231000000_brand_handle_guard_reads_request_claims.sql.
-- One transaction, rolled back. The rows are made up.
--   tag fix    the baseline's text gives the wrong answer when only request.jwt.claims is set
--       strict the two settings disagree; the migration refuses where the baseline's text let it pass
--       same   the answer must be the same before and after
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL session_replication_role = replica;   -- triggers and foreign keys off for the made-up rows
INSERT INTO auth.users (id, email) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'brand@example.test'),
  ('d0000000-0000-4000-8000-000000000002', 'creator@example.test');
INSERT INTO public.profiles (id, handle, display_name) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'brandone', 'Brand One'),
  ('d0000000-0000-4000-8000-000000000002', 'creatortwo', 'Creator Two');
INSERT INTO public.brand_identities (user_id, sokosauti_brand_user_id, brand_username, business_name)
  VALUES ('d0000000-0000-4000-8000-000000000001', 'made-up-brand-1', 'brandone', 'Brand One');
SET LOCAL session_replication_role = origin;

-- The answer of one statement for one caller: the role the Data API switches to and the request
-- settings. NULL leaves a setting as the session has it. Everything is undone before it returns.
CREATE FUNCTION pg_temp.answer(p_role text, p_claims text, p_legacy text, p_stmt text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  BEGIN
    IF p_claims IS NOT NULL THEN PERFORM set_config('request.jwt.claims', p_claims, true); END IF;
    IF p_legacy IS NOT NULL THEN PERFORM set_config('request.jwt.claim.role', p_legacy, true); END IF;
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE p_stmt INTO r;
    RAISE EXCEPTION USING ERRCODE = 'Z9001', MESSAGE = 'done';
  EXCEPTION
    WHEN SQLSTATE 'Z9001' THEN NULL;
    WHEN OTHERS THEN r := 'refused: ' || SQLERRM;
  END;
  RETURN coalesce(r, 'null');
END $$;

CREATE TEMP TABLE handle_cases (
  id text PRIMARY KEY, tag text NOT NULL, as_role text NOT NULL, claims text, legacy text,
  stmt text NOT NULL, want_old text NOT NULL, want_new text NOT NULL, what text NOT NULL, got text
);
DO $do$
DECLARE
  SR CONSTANT text := '{"role": "service_role", "iss": "supabase"}';
  BRAND CONSTANT text := '{"role": "authenticated", "sub": "d0000000-0000-4000-8000-000000000001"}';
  CREATOR CONSTANT text := '{"role": "authenticated", "sub": "d0000000-0000-4000-8000-000000000002"}';
  RENAME_BRAND CONSTANT text := $q$WITH x AS (UPDATE public.profiles SET handle = 'brandrenamed' WHERE id = 'd0000000-0000-4000-8000-000000000001' RETURNING 1) SELECT count(*)::text FROM x$q$;
  RENAME_CREATOR CONSTANT text := $q$WITH x AS (UPDATE public.profiles SET handle = 'creatornew' WHERE id = 'd0000000-0000-4000-8000-000000000002' RETURNING 1) SELECT count(*)::text FROM x$q$;
  TAKE_BRAND_NAME CONSTANT text := $q$WITH x AS (UPDATE public.profiles SET handle = 'BrandOne' WHERE id = 'd0000000-0000-4000-8000-000000000002' RETURNING 1) SELECT count(*)::text FROM x$q$;
  MANAGED CONSTANT text := 'refused: Brand usernames are managed on SokoSauti.com';
  c record;
BEGIN
  INSERT INTO handle_cases (id, tag, as_role, claims, legacy, stmt, want_old, want_new, what) VALUES
  -- H01 is first on purpose: nothing has touched the request settings in this session yet.
  ('H01', 'same',   'postgres',      NULL,    NULL, RENAME_BRAND, MANAGED, MANAGED, 'a database session with no request settings renames a linked brand: refused, as before'),
  ('H02', 'fix',    'service_role',  SR,      NULL, RENAME_BRAND, MANAGED, '1',     'the service role through the Data API (only request.jwt.claims set) renames a linked brand, as brand sign-in does'),
  ('H03', 'same',   'authenticated', BRAND,   NULL, RENAME_BRAND, MANAGED, MANAGED, 'the signed-in brand renames itself: refused'),
  ('H04', 'same',   'anon',          '{"role": "anon"}', NULL, RENAME_BRAND, 'refused: permission denied for table profiles', 'refused: permission denied for table profiles', 'the anonymous role may not read profiles, so it cannot update one'),
  ('H05', 'same',   'authenticated', CREATOR, NULL, RENAME_BRAND, '0', '0', 'another signed-in user reaches no row of the brand'),
  ('H06', 'same',   'authenticated', CREATOR, NULL, RENAME_CREATOR, '1', '1', 'a creator renames their own profile: allowed'),
  ('H07', 'same',   'service_role',  SR,      NULL, TAKE_BRAND_NAME, 'refused: That username is reserved by a linked brand', 'refused: That username is reserved by a linked brand', 'nobody takes a linked brand''s username, the service role included'),
  ('H08', 'same',   'postgres',      '{}',    'service_role', RENAME_BRAND, '1', '1', 'a database session whose claims name no role and that sets the older setting by hand: allowed, as before'),
  ('H09', 'same',   'service_role',  SR,      'authenticated', RENAME_BRAND, MANAGED, MANAGED, 'claims say service role, the older setting says authenticated: refused'),
  ('H10', 'strict', 'postgres',      BRAND,   'service_role', RENAME_BRAND, '1', MANAGED, 'the token says authenticated, the older setting says service role: refused');
  FOR c IN SELECT * FROM handle_cases ORDER BY id LOOP
    UPDATE handle_cases SET got = pg_temp.answer(c.as_role, c.claims, c.legacy, c.stmt) WHERE id = c.id;
  END LOOP;
END
$do$;

SELECT zz.ok(got = CASE :'phase' WHEN 'old' THEN want_old ELSE want_new END,
             id || ' ' || rpad(tag, 7) || what || ' [' || got || ']')
  FROM handle_cases ORDER BY id;
SELECT zz.ok(count(*) FILTER (WHERE want_old <> want_new) = 2 AND count(*) = 10,
             CASE :'phase' WHEN 'old' THEN 'the baseline''s function gives the answers above: H02 is the fault, H10 the gap'
                  ELSE 'after the migration 2 of the 10 answers differ from the baseline''s: H02 (fix) and H10 (strict)' END)
  FROM handle_cases;
-- Empty settings and claims that are not JSON are not asked here: this harness's stand-in for auth.uid()
-- fails on them before the guard runs. The same expression is asked both in the SokoSauti repository
-- (scripts/verify-role-claims, cases K10 and K12).
ROLLBACK;
