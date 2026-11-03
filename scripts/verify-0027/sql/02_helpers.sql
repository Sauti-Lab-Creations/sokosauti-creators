-- verify-0027's own helpers (verify-0021's zz.ok, zz.raises, zz.as_user, zz.as_service and
-- zz.as_owner are loaded first).

-- Acts as a visitor with only the publishable key, for the rest of the transaction.
CREATE OR REPLACE FUNCTION zz.as_anon() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE anon';
END $$;
GRANT EXECUTE ON FUNCTION zz.as_anon() TO PUBLIC;

-- The SQLSTATE a statement raises ('none' when it runs), without its message.
CREATE OR REPLACE FUNCTION zz.code(stmt text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RETURN 'none';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLSTATE;
END $$;
GRANT EXECUTE ON FUNCTION zz.code(text) TO PUBLIC;

-- The number of rows an UPDATE or DELETE touched (or -1 and the SQLSTATE in the notice when it raised).
CREATE OR REPLACE FUNCTION zz.touched(stmt text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  EXECUTE stmt;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'touched: % %', SQLSTATE, SQLERRM;
  RETURN -1;
END $$;
GRANT EXECUTE ON FUNCTION zz.touched(text) TO PUBLIC;

-- Everything 0027 changes in the catalog, as one digest: the policies of the three chat tables and of
-- storage.objects, the table and column privileges of the chat tables, the claims and the throttle,
-- the privileges, bodies and settings of the functions it touches, the triggers on profiles, the chat
-- tables and the claims, the realtime publication's tables, the claims' columns and CHECKs, the staging
-- bucket, the throttle table and the normaliser's holds. Privileges are compared exploded and sorted (an ACL's order can change with a regrant).
CREATE TABLE IF NOT EXISTS zz.cat (name text PRIMARY KEY, digest text NOT NULL, body text NOT NULL);
CREATE OR REPLACE FUNCTION zz.cat27(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE b text;
BEGIN
  SELECT concat_ws(E'\n',
    (SELECT string_agg(format('policy %s.%s %s %s %s %s %s', schemaname, tablename, policyname, cmd, roles::text,
                              coalesce(qual, '-'), coalesce(with_check, '-')), E'\n'
                       ORDER BY schemaname, tablename, policyname)
       FROM pg_policies
      WHERE (schemaname = 'public' AND tablename IN ('conversations', 'conversation_participants', 'messages',
                                                      'video_normalization_claims', 'sign_in_attempts',
                                                      'video_normalization_holds'))
         OR (schemaname = 'storage' AND tablename = 'objects')),
    (SELECT string_agg(format('grant %s %s %s', c.relname, a.grantee::regrole, a.privilege_type), E'\n'
                       ORDER BY c.relname, a.grantee::regrole::text, a.privilege_type)
       FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('conversations', 'conversation_participants', 'messages',
                          'video_normalization_claims', 'sign_in_attempts', 'video_normalization_holds')
        AND a.grantee <> 0),
    (SELECT string_agg(format('colgrant %s.%s %s %s', c.relname, t.attname, a.grantee::regrole, a.privilege_type), E'\n'
                       ORDER BY c.relname, t.attname, a.grantee::regrole::text, a.privilege_type)
       FROM pg_class c JOIN pg_attribute t ON t.attrelid = c.oid AND t.attnum > 0 AND NOT t.attisdropped
            CROSS JOIN LATERAL aclexplode(t.attacl) a
      WHERE c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('conversations', 'conversation_participants', 'messages')),
    (SELECT string_agg(format('fn %s %s %s %s %s', p.oid::regprocedure, p.prosecdef, coalesce(p.proconfig::text, '-'),
                              md5(p.prosrc),
                              (SELECT string_agg(i, ',' ORDER BY i)
                                 FROM (SELECT format('%s:%s', CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE x.grantee::regrole::text END,
                                                     x.privilege_type) AS i
                                         FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x) acl)), E'\n'
                       ORDER BY p.oid::regprocedure::text)
       FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname IN ('request_verification', 'has_role', 'approved_verified_count', 'beta50_slots_remaining',
                          'is_handle_available', 'increment_post_views', 'normalize_staging_path_ok',
                          'is_conversation_member', 'has_follow_link', 'is_suspended', 'is_booked_media',
                          'settle_my_premium', 'protect_profile_sensitive_insert', 'one_direct_chat_per_pair',
                          'one_live_claim_per_helper')),
    (SELECT string_agg(format('trigger %s.%s %s %s %s', c.relname, t.tgname, t.tgtype, t.tgfoid::regproc, t.tgenabled), E'\n'
                       ORDER BY c.relname, t.tgname)
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
        AND c.relname IN ('profiles', 'conversations', 'conversation_participants', 'messages', 'video_normalization_claims')),
    (SELECT string_agg(format('pub %s.%s', schemaname, tablename), E'\n' ORDER BY schemaname, tablename)
       FROM pg_publication_tables WHERE pubname = 'supabase_realtime'),
    (SELECT string_agg(format('col %s %s %s', attname, format_type(atttypid, atttypmod), attnotnull), E'\n' ORDER BY attnum)
       FROM pg_attribute WHERE attrelid = 'public.video_normalization_claims'::regclass AND attnum > 0 AND NOT attisdropped),
    (SELECT string_agg(format('check %s %s', conname, pg_get_constraintdef(oid)), E'\n' ORDER BY conname)
       FROM pg_constraint WHERE conrelid = 'public.video_normalization_claims'::regclass),
    (SELECT string_agg(format('bucket %s %s %s %s', id, public, file_size_limit, allowed_mime_types), E'\n' ORDER BY id)
       FROM storage.buckets WHERE id = 'normalize-staging'),
    'throttle ' || coalesce(to_regclass('public.sign_in_attempts')::text, 'absent'),
    'holds ' || coalesce(to_regclass('public.video_normalization_holds')::text, 'absent'))
  INTO b;
  INSERT INTO zz.cat VALUES (p_name, md5(b), b)
  ON CONFLICT (name) DO UPDATE SET digest = EXCLUDED.digest, body = EXCLUDED.body;
  RETURN md5(b);
END $$;

-- The rows a re-run must not change: chats, claims, profiles' verification, the throttle.
CREATE OR REPLACE FUNCTION zz.take27(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT md5(concat_ws('|',
    (SELECT string_agg(to_jsonb(c)::text, ',' ORDER BY c.id) FROM public.conversations c),
    (SELECT string_agg(to_jsonb(p)::text, ',' ORDER BY p.conversation_id, p.user_id) FROM public.conversation_participants p),
    (SELECT string_agg(to_jsonb(m)::text, ',' ORDER BY m.id) FROM public.messages m),
    (SELECT string_agg(to_jsonb(v)::text, ',' ORDER BY v.post_id) FROM public.video_normalization_claims v),
    (SELECT string_agg(format('%s %s %s', id, verified, verification_status), ',' ORDER BY id) FROM public.profiles)))
    INTO d;
  INSERT INTO zz.snap VALUES (p_name, d) ON CONFLICT (name) DO UPDATE SET digest = EXCLUDED.digest;
  RETURN d;
END $$;

CREATE OR REPLACE FUNCTION zz.same_cat(a text, b text) RETURNS boolean LANGUAGE sql AS $$
  SELECT (SELECT digest FROM zz.cat WHERE name = a) = (SELECT digest FROM zz.cat WHERE name = b) $$;
