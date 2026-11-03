-- After 0027. Every scenario is rolled back. Roles: zz.as_anon (the publishable key only),
-- zz.as_user (a signed-in user: SET LOCAL ROLE authenticated with request.jwt.claims), zz.as_service
-- (the server's service role).
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

-- T1 Objects and grants. ----------------------------------------------------------------------------
SELECT zz.ok(NOT has_table_privilege(r, t, p), format('T1 %s has no %s on %s', r, p, t))
  FROM unnest(ARRAY['anon', 'authenticated']) r,
       unnest(ARRAY['public.conversations', 'public.conversation_participants', 'public.messages']) t,
       unnest(ARRAY['INSERT', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
 ORDER BY 1;
SELECT zz.ok(NOT has_table_privilege('anon', t, 'SELECT') AND NOT has_table_privilege('anon', t, 'UPDATE')
             AND has_table_privilege('authenticated', t, 'SELECT') AND NOT has_table_privilege('authenticated', t, 'UPDATE'),
             'T1 ' || t || ': signed-in users read it (RLS decides which rows), visitors nothing, nobody updates the whole row')
  FROM unnest(ARRAY['public.conversations', 'public.conversation_participants', 'public.messages']) t;
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.conversations'::regclass AND attnum > 0
                          AND NOT attisdropped AND has_column_privilege('authenticated', 'public.conversations', attname, 'UPDATE')),
             'T1 conversations: no column a signed-in user may update (a rename goes through a server function; attack review ATK-C2)');
SELECT zz.ok(
  (SELECT array_agg(attname ORDER BY attname) FROM pg_attribute
    WHERE attrelid = 'public.conversation_participants'::regclass AND attnum > 0 AND NOT attisdropped
      AND has_column_privilege('authenticated', 'public.conversation_participants', attname, 'UPDATE')) = ARRAY['last_read_at']::name[],
  'T1 conversation_participants: a signed-in user may update only last_read_at');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.messages'::regclass AND attnum > 0
                          AND NOT attisdropped AND has_column_privilege('authenticated', 'public.messages', attname, 'UPDATE')),
             'T1 messages: no column a signed-in user may update');
SELECT zz.ok(bool_and(has_table_privilege('service_role', t, p)), 'T1 the service role keeps every privilege on ' || t)
  FROM unnest(ARRAY['public.conversations', 'public.conversation_participants', 'public.messages',
                    'public.video_normalization_claims', 'public.sign_in_attempts',
                    'public.video_normalization_holds']) t,
       unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p
 GROUP BY t ORDER BY t;
SELECT zz.ok(
  (SELECT array_agg(tablename || '.' || policyname || ' ' || cmd ORDER BY tablename, policyname) FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('conversations', 'conversation_participants', 'messages')) =
  ARRAY['conversation_participants.participants_select_member SELECT', 'conversation_participants.participants_update_own UPDATE',
        'conversations.conversations_select_member SELECT', 'messages.messages_select_member SELECT'],
  'T1 the chat policies: three reads and your own read mark; no INSERT, DELETE or rename policy');
SELECT zz.ok((SELECT array_agg(tablename::text ORDER BY tablename) FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
               AND schemaname = 'public' AND tablename IN ('messages', 'conversations', 'conversation_participants')) = ARRAY['messages'],
             'T1 realtime still publishes messages (each change goes through the subscriber''s SELECT policy), and no longer '
             'conversations or conversation_participants: nothing subscribes to them, and a DELETE event carries its key '
             'to every subscriber unfiltered (a member pair)');
SELECT zz.ok((SELECT array_agg(format('%s %s %s', p.oid::regprocedure, p.prosecdef, p.proconfig) ORDER BY p.proname) FROM pg_proc p
               WHERE p.oid IN ('public.is_conversation_member(uuid, uuid)'::regprocedure, 'public.is_suspended(uuid)'::regprocedure))
             = ARRAY['is_conversation_member(uuid,uuid) t {"search_path=public, pg_temp"}',
                     'is_suspended(uuid) t {"search_path=public, pg_temp"}'],
             'T1 is_conversation_member and is_suspended keep their signatures (every policy calls them unchanged), SECURITY DEFINER, fixed search path');
SELECT zz.ok((SELECT array_agg(format('%s.%s %s', c.relname, t.tgname, t.tgfoid::regproc) ORDER BY c.relname, t.tgname)
                FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
               WHERE NOT t.tgisinternal AND t.tgname IN ('profiles_protect_sensitive_insert', 'conversation_participants_one_direct_per_pair',
                                                         'video_normalization_claims_one_per_helper'))
             = ARRAY['conversation_participants.conversation_participants_one_direct_per_pair one_direct_chat_per_pair',
                     'profiles.profiles_protect_sensitive_insert protect_profile_sensitive_insert',
                     'video_normalization_claims.video_normalization_claims_one_per_helper one_live_claim_per_helper'],
             'T1 the three guards: a new profile row starts unverified (ATK-C4), one direct chat per pair (ATK-C3), one live claim per helper (ATK-L1)');
SELECT zz.ok(NOT bool_or(p.prosecdef) AND NOT bool_or(has_function_privilege(r, p.oid, 'EXECUTE')),
             'T1 ... their functions run as the caller, and no client role may call them: ' || r)
  FROM pg_proc p, unnest(ARRAY['anon', 'authenticated']) r
 WHERE p.oid IN ('public.protect_profile_sensitive_insert()'::regprocedure, 'public.one_direct_chat_per_pair()'::regprocedure,
                 'public.one_live_claim_per_helper()'::regprocedure)
 GROUP BY r ORDER BY r;

SELECT zz.ok(to_regprocedure('public.request_verification(uuid)') IS NULL, 'T1 request_verification is gone');
SELECT zz.ok(NOT has_function_privilege(r, f, 'EXECUTE') AND has_function_privilege('service_role', f, 'EXECUTE'),
             format('T1 %s: not %s; the service role keeps it', f, r))
  FROM unnest(ARRAY['public.has_role(uuid, public.app_role)', 'public.approved_verified_count()',
                    'public.beta50_slots_remaining()', 'public.is_handle_available(text)',
                    'public.increment_post_views(uuid)', 'public.increment_post_views(uuid, text)']) f,
       unnest(ARRAY['anon', 'authenticated']) r
 ORDER BY 1;
SELECT zz.ok(has_function_privilege('authenticated', f, 'EXECUTE') AND NOT has_function_privilege('anon', f, 'EXECUTE'),
             'T1 kept for signed-in users (a policy or /billing calls it as them): ' || f)
  FROM unnest(ARRAY['public.is_conversation_member(uuid, uuid)', 'public.has_follow_link(uuid, uuid)',
                    'public.is_suspended(uuid)', 'public.is_booked_media(text)', 'public.settle_my_premium()',
                    'public.normalize_staging_path_ok(text)']) f;
SELECT zz.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND p.proname NOT IN ('is_conversation_member', 'has_follow_link', 'is_suspended', 'is_booked_media',
                           'settle_my_premium', 'normalize_staging_path_ok')),
  'T1 no other SECURITY DEFINER function a signed-in user can run');
SELECT zz.ok(EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.normalize_staging_path_ok(text)'::regprocedure
                      AND prosecdef AND provolatile = 's' AND proconfig = '{"search_path=public, pg_temp"}'),
             'T1 normalize_staging_path_ok: SECURITY DEFINER, STABLE, fixed search path');

SELECT zz.ok((SELECT public = false AND file_size_limit = 524288000 AND allowed_mime_types = ARRAY['video/mp4']
                FROM storage.buckets WHERE id = 'normalize-staging'),
             'T1 normalize-staging is private, MP4 only, 500 MB at most');
SELECT zz.ok((SELECT array_agg(policyname::text || ' ' || cmd || ' ' || roles::text ORDER BY policyname) FROM pg_policies
               WHERE schemaname = 'storage' AND tablename = 'objects'
                 AND (coalesce(qual, '') || coalesce(with_check, '')) LIKE '%normalize-staging%')
             = ARRAY['normalize_staging_insert_claimed INSERT {authenticated}', 'normalize_staging_read_own SELECT {authenticated}'],
             'T1 only two storage policies name normalize-staging: upload to your claim, read your own; none for visitors, no UPDATE or DELETE');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
                          AND permissive = 'PERMISSIVE' AND (coalesce(qual, '') || coalesce(with_check, '')) NOT LIKE '%normalize-staging%'
                          AND (coalesce(qual, '') || coalesce(with_check, '')) NOT LIKE '%creator-media%'),
             'T1 every other permissive storage policy is scoped to creator-media');
SELECT zz.ok(EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.video_normalization_claims'::regclass
                      AND attname = 'source_duration_ms' AND atttypid = 'integer'::regtype AND NOT attnotnull),
             'T1 claims.source_duration_ms (integer, NULL for claims made before)');
SELECT zz.ok(NOT has_table_privilege(r, 'public.video_normalization_claims', p), format('T1 %s has no %s on the claims', r, p))
  FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p ORDER BY 1;

SELECT zz.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.video_normalization_holds'::regclass)
             AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'video_normalization_holds'),
             'T1 video_normalization_holds has RLS on and no policy');
SELECT zz.ok(NOT has_table_privilege(r, 'public.video_normalization_holds', p), format('T1 %s has no %s on the holds', r, p))
  FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p ORDER BY 1;
SELECT zz.ok((SELECT confdeltype FROM pg_constraint WHERE conrelid = 'public.video_normalization_holds'::regclass
               AND contype = 'f' AND confrelid = 'public.posts'::regclass) = 'c',
             'T1 a hold goes with its post (ON DELETE CASCADE)');

SELECT zz.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.sign_in_attempts'::regclass), 'T1 sign_in_attempts has RLS on');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sign_in_attempts'),
             'T1 ... and no policy');
SELECT zz.ok(NOT has_table_privilege(r, 'public.sign_in_attempts', p), format('T1 %s has no %s on sign_in_attempts', r, p))
  FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p ORDER BY 1;
SELECT zz.ok((SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'sign_in_attempts') = 4,
             'T1 sign_in_attempts: its key and three lookups (identifier, address, age)');

-- T2 A stranger who has a chat's id (C-1). ------------------------------------------------------------
BEGIN;
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok(zz.code($$INSERT INTO public.conversation_participants (conversation_id, user_id)
                       VALUES ('11111111-1111-4111-8111-111111111111', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$) = '42501',
             'T2 the stranger cannot add their own row to C1 (permission denied)');
SELECT zz.ok(zz.code($$INSERT INTO public.conversation_participants (conversation_id, user_id)
                       VALUES ('22222222-2222-4222-8222-222222222222', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$) = '42501',
             'T2 ... nor to the brand chat C2');
SELECT zz.ok((SELECT count(*) FROM public.messages) = 0, 'T2 the stranger reads no message of any chat');
SELECT zz.ok((SELECT count(*) FROM public.messages WHERE id IN ('a1000000-0000-4000-8000-000000000001',
                                                                'a2000000-0000-4000-8000-000000000002')) = 0,
             'T2 ... not even by id, which is the check realtime runs as the subscriber for each new row');
SELECT zz.ok((SELECT count(*) FROM public.conversation_participants) = 0
             AND (SELECT count(*) FROM public.conversations) = 0,
             'T2 ... and sees no chat and no member');
SELECT zz.ok(zz.code($$INSERT INTO public.messages (conversation_id, sender_id, body)
                       VALUES ('11111111-1111-4111-8111-111111111111', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'x')$$) = '42501',
             'T2 the stranger cannot post in C1');
SELECT zz.ok(zz.code($$UPDATE public.conversations SET title = 'taken' WHERE id = '11111111-1111-4111-8111-111111111111'$$) = '42501'
             AND zz.code($$UPDATE public.conversations SET title = 'taken' WHERE id = '33333333-3333-4333-8333-333333333333'$$) = '42501',
             'T2 ... cannot rename C1 or the group G1 (permission denied)');
SELECT zz.ok(zz.touched($$UPDATE public.conversation_participants SET last_read_at = now()
                          WHERE conversation_id = '11111111-1111-4111-8111-111111111111'$$) = 0,
             'T2 ... and moves no one''s read mark');
-- Attack review ATK-C1: is_conversation_member is an RPC too (POST /rest/v1/rpc/is_conversation_member), and every
-- signed-in user can list every profile id. It answered about anyone, so 109 calls named a chat's members.
SELECT zz.ok((SELECT count(*) FROM public.profiles p
               WHERE public.is_conversation_member('11111111-1111-4111-8111-111111111111', p.id)
                  OR public.is_conversation_member('22222222-2222-4222-8222-222222222222', p.id)
                  OR public.is_conversation_member('33333333-3333-4333-8333-333333333333', p.id)) = 0,
             'T2 ... nor learns who is in C1, the brand chat or G1 by asking is_conversation_member about every profile');
SELECT zz.ok((SELECT count(*) FROM public.profiles p WHERE public.is_suspended(p.id)) = 0,
             'T2 ... nor who is suspended by asking is_suspended about every profile');
ROLLBACK;
BEGIN;
SELECT zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
SELECT zz.ok(public.is_conversation_member('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
             AND NOT public.is_conversation_member('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
             AND NOT public.is_conversation_member('22222222-2222-4222-8222-222222222222', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
             'T2 is_conversation_member answers only about the caller: yes for A herself, no for anyone she asks about');
ROLLBACK;
BEGIN;
SELECT zz.as_user('55555555-5555-4555-8555-555555555555');
SELECT zz.ok(public.is_suspended('55555555-5555-4555-8555-555555555555')
             AND NOT public.is_suspended('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
             'T2 is_suspended answers about the caller (the storage policies'' question) and no one else');
ROLLBACK;
SELECT zz.ok((SELECT count(*) FROM public.conversation_participants WHERE user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc') = 0,
             'T2 the stranger is in no chat');

BEGIN;
SELECT zz.as_anon();
SELECT zz.ok(zz.code('SELECT count(*) FROM public.messages') = '42501'
             AND zz.code('SELECT count(*) FROM public.conversations') = '42501'
             AND zz.code('SELECT count(*) FROM public.conversation_participants') = '42501',
             'T2 a visitor with the publishable key reads no chat table at all (permission denied)');
SELECT zz.ok(zz.code($$INSERT INTO public.conversation_participants (conversation_id, user_id)
                       VALUES ('11111111-1111-4111-8111-111111111111', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$) = '42501',
             'T2 ... nor writes one');
ROLLBACK;

-- T3 Nobody creates a chat from the browser (C-2). ---------------------------------------------------
BEGIN;
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok(zz.code($$INSERT INTO public.conversations (id, is_group, created_by)
                       VALUES ('99999999-9999-4999-8999-999999999999', true, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$) = '42501',
             'T3 a stranger cannot create a group');
SELECT zz.ok(zz.code($$INSERT INTO public.conversations (is_group, created_by)
                       VALUES (false, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$) = '42501',
             'T3 ... nor a direct chat');
ROLLBACK;
BEGIN;
SELECT zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
SELECT zz.ok(zz.code($$INSERT INTO public.conversations (is_group, created_by)
                       VALUES (false, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$) = '42501',
             'T3 nor can a creator who follows the peer: chats are made by the server only');
SELECT zz.ok(zz.code($$INSERT INTO public.conversation_participants (conversation_id, user_id)
                       VALUES ('11111111-1111-4111-8111-111111111111', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$) = '42501',
             'T3 and the chat''s creator cannot add anyone to it from the browser');
ROLLBACK;

-- T4 Members still read, mark read, rename a group; they post through the server. --------------------
BEGIN;
SELECT zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
SELECT zz.ok((SELECT count(*) FROM public.messages WHERE conversation_id = '11111111-1111-4111-8111-111111111111') = 3
             AND (SELECT count(*) FROM public.messages WHERE conversation_id = '22222222-2222-4222-8222-222222222222') = 2,
             'T4 A reads every message of C1 and of the brand chat C2');
SELECT zz.ok((SELECT count(*) FROM public.conversations) = 3
             AND (SELECT count(*) FROM public.conversation_participants WHERE conversation_id = '11111111-1111-4111-8111-111111111111') = 2,
             'T4 ... her three chats and their members');
SELECT zz.ok(zz.touched($$UPDATE public.conversation_participants SET last_read_at = now()
                          WHERE conversation_id = '11111111-1111-4111-8111-111111111111'
                            AND user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$) = 1,
             'T4 she moves her own read mark (markConversationRead)');
SELECT zz.ok(zz.touched($$UPDATE public.conversation_participants SET last_read_at = now()
                          WHERE conversation_id = '11111111-1111-4111-8111-111111111111'
                            AND user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$) = 0,
             'T4 ... never B''s');
SELECT zz.ok(zz.code($$UPDATE public.conversation_participants SET conversation_id = '33333333-3333-4333-8333-333333333333'
                       WHERE conversation_id = '11111111-1111-4111-8111-111111111111'
                         AND user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$) = '42501'
             AND zz.code($$UPDATE public.conversation_participants SET user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
                           WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$) = '42501',
             'T4 she cannot move her row to another chat or hand it to someone else');
SELECT zz.ok(zz.code($$DELETE FROM public.conversation_participants WHERE user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$) = '42501',
             'T4 no one removes a membership from the browser (the app has no Leave)');
SELECT zz.ok(zz.code($$UPDATE public.conversations SET title = repeat('Z', 100000) WHERE id = '33333333-3333-4333-8333-333333333333'$$) = '42501'
             AND zz.code($$UPDATE public.conversations SET avatar_url = 'https://tracker.invalid/p.gif'
                           WHERE id = '33333333-3333-4333-8333-333333333333'$$) = '42501'
             AND zz.code($$UPDATE public.conversations SET title = 'Us' WHERE id = '11111111-1111-4111-8111-111111111111'$$) = '42501',
             'T4 no member renames a chat or changes its picture from the browser, group or direct (unmoderated, '
             'any length, any image host; attack review ATK-C2): a rename goes through a server function');
SELECT zz.ok(zz.code($$UPDATE public.conversations SET last_message_at = now() WHERE id = '11111111-1111-4111-8111-111111111111'$$) = '42501'
             AND zz.code($$UPDATE public.conversations SET is_group = true WHERE id = '11111111-1111-4111-8111-111111111111'$$) = '42501'
             AND zz.code($$UPDATE public.conversations SET created_by = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
                           WHERE id = '33333333-3333-4333-8333-333333333333'$$) = '42501',
             'T4 no other column of a chat (last_message_at is the server''s)');
SELECT zz.ok(zz.code($$INSERT INTO public.messages (conversation_id, sender_id, body)
                       VALUES ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'direct')$$) = '42501'
             AND zz.code($$INSERT INTO public.messages (conversation_id, sender_id, body, created_at, external_id)
                           VALUES ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                                   'not filtered', '2020-01-01', 'ss:msg-2')$$) = '42501',
             'T4 a member cannot post straight through PostgREST (no filter skipped, no backdating, no SokoSauti id taken)');
SELECT zz.ok(zz.code($$DELETE FROM public.messages WHERE sender_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$) = '42501'
             AND zz.code($$UPDATE public.messages SET body = 'edited' WHERE sender_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$) = '42501',
             'T4 ... nor edit or delete one');
ROLLBACK;
BEGIN;
SELECT zz.as_user('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
SELECT zz.ok((SELECT count(*) FROM public.messages) = 2
             AND (SELECT count(*) FROM public.messages WHERE conversation_id = '11111111-1111-4111-8111-111111111111') = 0,
             'T4 the brand reads its own chat C2, never C1');
ROLLBACK;
BEGIN;
SELECT zz.as_user('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
SELECT zz.ok((SELECT count(*) FROM public.messages) = 3, 'T4 B reads C1 (and G1 has no messages), never the brand chat');
ROLLBACK;

-- T5 The server's path (service role): open a chat, post, the SokoSauti relay. ------------------------
BEGIN;
SELECT zz.as_service();
INSERT INTO public.conversations (id, is_group, created_by)
VALUES ('44444444-4444-4444-8444-444444444444', false, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
INSERT INTO public.conversation_participants (conversation_id, user_id) VALUES
  ('44444444-4444-4444-8444-444444444444', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
  ('44444444-4444-4444-8444-444444444444', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd');
INSERT INTO public.messages (conversation_id, sender_id, body)
VALUES ('44444444-4444-4444-8444-444444444444', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'first');
UPDATE public.conversations SET last_message_at = now() WHERE id = '44444444-4444-4444-8444-444444444444';
INSERT INTO public.messages (conversation_id, sender_id, body, created_at, external_id)
VALUES ('22222222-2222-4222-8222-222222222222', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'from the brand inbox', now(), 'ss:msg-2');
SELECT zz.ok(zz.code($$INSERT INTO public.messages (conversation_id, sender_id, body)
                       VALUES ('44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555', 'x')$$) = '42501',
             'T5 the service role still cannot post as a suspended account (0018''s trigger)');
SELECT zz.as_user('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
SELECT zz.ok((SELECT count(*) FROM public.messages WHERE conversation_id = '44444444-4444-4444-8444-444444444444') = 1,
             'T5 the server opened H''s chat with the brand and H reads it');
SELECT zz.as_user('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
SELECT zz.ok((SELECT count(*) FROM public.messages WHERE conversation_id = '44444444-4444-4444-8444-444444444444') = 1
             AND (SELECT count(*) FROM public.messages WHERE conversation_id = '22222222-2222-4222-8222-222222222222') = 3,
             'T5 ... so does the brand, and the relayed SokoSauti message is in C2');
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok((SELECT count(*) FROM public.messages) = 0, 'T5 the stranger still reads nothing');
ROLLBACK;
-- A suspended member of a group can't rename it either (no 0018-style guard is needed: nobody can).
BEGIN;
INSERT INTO public.conversation_participants (conversation_id, user_id)
VALUES ('33333333-3333-4333-8333-333333333333', '55555555-5555-4555-8555-555555555555');
SELECT zz.as_user('55555555-5555-4555-8555-555555555555');
SELECT zz.ok(zz.code($$UPDATE public.conversations SET title = 'Official SokoSauti Support'
                       WHERE id = '33333333-3333-4333-8333-333333333333'$$) = '42501',
             'T4 a suspended member of G1 cannot rename it');
ROLLBACK;
-- One direct chat per pair (attack review ATK-C3): two startDirectConversation calls at once (a double tap,
-- two tabs) each found no chat and made one. The second pair of members is refused (23505); the server
-- then deletes its half-made chat and answers the first. Groups are not affected. The concurrent case is
-- run.sh's RACE step.
BEGIN;
SELECT zz.as_service();
INSERT INTO public.conversations (id, is_group, created_by)
VALUES ('66666666-6666-4666-8666-666666666666', false, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
SELECT zz.ok(zz.code($$INSERT INTO public.conversation_participants (conversation_id, user_id) VALUES
                       ('66666666-6666-4666-8666-666666666666', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
                       ('66666666-6666-4666-8666-666666666666', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$) = '23505',
             'T5 a second direct chat for A and B is refused (they have C1)');
SELECT zz.ok(zz.code($$INSERT INTO public.conversation_participants (conversation_id, user_id) VALUES
                       ('66666666-6666-4666-8666-666666666666', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
                       ('66666666-6666-4666-8666-666666666666', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')$$) = 'none',
             'T5 ... while a new pair (B and H) gets its first');
INSERT INTO public.conversations (id, is_group, created_by)
VALUES ('77777777-7777-4777-8777-777777777777', true, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
SELECT zz.ok(zz.code($$INSERT INTO public.conversation_participants (conversation_id, user_id) VALUES
                       ('77777777-7777-4777-8777-777777777777', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
                       ('77777777-7777-4777-8777-777777777777', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$$) = 'none',
             'T5 ... and a second group of A and B is still allowed (only direct chats are one per pair)');
ROLLBACK;

-- T6 Verification and staff checks (C-8). -------------------------------------------------------------
BEGIN;
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok(zz.code($$SELECT public.request_verification('cccccccc-cccc-4ccc-8ccc-cccccccccccc')$$) = '42883',
             'T6 request_verification no longer exists');
SELECT zz.ok(zz.code($$SELECT public.has_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'brand')$$) = '42501'
             AND zz.code($$SELECT public.approved_verified_count()$$) = '42501'
             AND zz.code($$SELECT public.beta50_slots_remaining()$$) = '42501'
             AND zz.code($$SELECT public.is_handle_available('amina')$$) = '42501'
             AND zz.code($$SELECT public.increment_post_views('00000000-0000-4000-8000-000000000101', 'k')$$) = '42501',
             'T6 a signed-in user may run none of the staff check and unused helpers (permission denied; the one-argument '
             'increment_post_views is ambiguous with the two-argument one, so T1 checks its grant)');
SELECT zz.ok(public.is_suspended('cccccccc-cccc-4ccc-8ccc-cccccccccccc') IS FALSE,
             'T6 is_suspended still runs for a signed-in user (the storage policies call it as them)');
SELECT zz.ok(NOT (SELECT verified FROM public.profiles WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
             'T6 the stranger is not verified');
SELECT zz.as_anon();
SELECT zz.ok(zz.code($$SELECT public.has_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'brand')$$) = '42501',
             'T6 nor may a visitor');
SELECT zz.as_service();
SELECT zz.ok(public.has_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'brand') AND public.approved_verified_count() >= 0,
             'T6 the service role still runs them (beta50AuditLog, foundingVerifiedCount)');
ROLLBACK;
-- Attack review ATK-C4: the protected-columns triggers fired on UPDATE only, and profiles_insert_own lets a
-- session write any column of its own new row. A session whose profile row is gone (account deletion
-- between deleting the profile and deleting the sign-in) could insert itself verified and Premium.
BEGIN;
DELETE FROM public.profiles WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok(zz.code($$INSERT INTO public.profiles (id, handle, display_name, verified, is_premium, tier, verification_status,
                                                    verified_at, premium_expires_at, disabled)
                       VALUES (auth.uid(), 'fresh', 'Fresh', true, true, 'Pro', 'approved', now(), now() + interval '1 year', true)$$) = 'none',
             'T6 a session with no profile row may still create its own (profiles_insert_own)');
SELECT zz.ok((SELECT NOT verified AND NOT is_premium AND tier = 'Starter' AND verification_status = 'none'
                     AND verified_at IS NULL AND premium_expires_at IS NULL AND NOT disabled
                FROM public.profiles WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
             'T6 ... but it starts unverified, not Premium, Starter (ATK-C4: no self-verify by INSERT)');
ROLLBACK;
BEGIN;
-- What GoTrue does on sign-up (handle_new_user writes the profile).
INSERT INTO auth.users (id, email) VALUES ('88888888-8888-4888-8888-888888888888', 'newcomer@example.com');
SELECT zz.ok((SELECT handle = 'newcomer' AND NOT verified FROM public.profiles WHERE id = '88888888-8888-4888-8888-888888888888'),
             'T6 sign-up still makes the profile (handle_new_user)');
DELETE FROM public.profiles WHERE id = '88888888-8888-4888-8888-888888888888';
SELECT zz.as_service();
INSERT INTO public.profiles (id, handle, display_name, verified, is_premium, tier)
VALUES ('88888888-8888-4888-8888-888888888888', 'served', 'Served', true, true, 'Pro');
SELECT zz.ok((SELECT verified AND is_premium AND tier = 'Pro' FROM public.profiles WHERE id = '88888888-8888-4888-8888-888888888888'),
             'T6 ... and the server (service role) still writes what it means to (the guard is for signed-in users only)');
ROLLBACK;

-- T7 The normaliser's staging (CR-S3). --------------------------------------------------------------
BEGIN;
SELECT zz.as_user('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
SELECT zz.ok(zz.code($$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('normalize-staging',
                       'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/00000000-0000-4000-8000-000000000101/f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1.mp4',
                       'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')$$) = 'none',
             'T7 the helper uploads to the staging path of the claim they hold');
SELECT zz.ok(zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('normalize-staging',
                       'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/00000000-0000-4000-8000-000000000101/f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2.mp4')$$) = '42501',
             'T7 ... not with another claim''s token');
SELECT zz.ok(zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('normalize-staging',
                       'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/00000000-0000-4000-8000-000000000102/f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2.mp4')$$) = '42501',
             'T7 ... not for a claim that has expired');
SELECT zz.ok(zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('normalize-staging',
                       'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/00000000-0000-4000-8000-000000000101/f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1.mov')$$) = '42501'
             AND zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('normalize-staging',
                           'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1.mp4')$$) = '42501'
             AND zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('normalize-staging',
                           'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee/x/00000000-0000-4000-8000-000000000101/f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1.mp4')$$) = '42501',
             'T7 ... not under any other name');
SELECT zz.ok(zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('creator-media',
                       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1700000000000-norm.mp4')$$) = '42501',
             'T7 ... and never into the owner''s folder in creator-media');
SELECT zz.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'normalize-staging') = 1,
             'T7 the helper reads back their own staged file (the upload API may)');
SELECT zz.ok(zz.touched($$UPDATE storage.objects SET metadata = '{"size": 1}'::jsonb WHERE bucket_id = 'normalize-staging'$$) = 0
             AND zz.touched($$UPDATE storage.objects SET name = name || '.x' WHERE bucket_id = 'normalize-staging'$$) = 0,
             'T7 ... but cannot change or replace it after the upload');
SELECT set_config('storage.allow_delete_query', 'true', true);
SELECT zz.ok(zz.touched($$DELETE FROM storage.objects WHERE bucket_id = 'normalize-staging'$$) = 0,
             'T7 ... nor delete it (the server removes it)');
SELECT zz.ok(zz.code('SELECT count(*) FROM public.video_normalization_claims') = '42501',
             'T7 the claims are the server''s only (permission denied)');
SELECT zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
SELECT zz.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'normalize-staging') = 0,
             'T7 the post''s owner cannot read the staged file (nobody plays it before the server copies it)');
SELECT zz.ok(zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('normalize-staging',
                       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/00000000-0000-4000-8000-000000000101/f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1.mp4')$$) = '42501',
             'T7 someone without the claim cannot stage a file for it, even in their own folder');
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'normalize-staging') = 0,
             'T7 a stranger cannot read it');
SELECT zz.as_anon();
SELECT zz.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'normalize-staging') = 0,
             'T7 nor can a visitor (and the bucket has no public URL)');
ROLLBACK;
-- A suspended helper with a live claim cannot stage either (0018's restrictive upload policy).
BEGIN;
INSERT INTO public.posts (id, creator_id, type, title, cover_url, media_url, trailer_url, slides, video_normalized)
VALUES ('00000000-0000-4000-8000-000000000103', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Video', 'Kilifi',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/103-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/103.mp4',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/103.mp4', '{}', false);
INSERT INTO public.video_normalization_claims (post_id, claimed_by, claim_token, expires_at)
VALUES ('00000000-0000-4000-8000-000000000103', '55555555-5555-4555-8555-555555555555',
        'f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3', now() + interval '1 hour');
SELECT zz.as_user('55555555-5555-4555-8555-555555555555');
SELECT zz.ok(zz.code($$INSERT INTO storage.objects (bucket_id, name) VALUES ('normalize-staging',
                       '55555555-5555-4555-8555-555555555555/00000000-0000-4000-8000-000000000103/f3f3f3f3-f3f3-4f3f-8f3f-f3f3f3f3f3f3.mp4')$$) = '42501',
             'T7 a suspended account cannot stage a file even with a live claim');
ROLLBACK;
BEGIN;
SELECT zz.as_service();
SELECT zz.ok(source_duration_ms IS NULL, 'T7 claims made before 0027 have no source length (the server refuses them)')
  FROM public.video_normalization_claims WHERE post_id = '00000000-0000-4000-8000-000000000101';
SELECT zz.ok(zz.code($$UPDATE public.video_normalization_claims SET source_duration_ms = 0$$) = '23514'
             AND zz.code($$UPDATE public.video_normalization_claims SET source_duration_ms = 21600001$$) = '23514'
             AND zz.code($$UPDATE public.video_normalization_claims SET source_duration_ms = 15000$$) = 'none',
             'T7 a source length is 1 ms to 6 hours');
ROLLBACK;
-- One live claim per helper (attack review ATK-L1): one Premium helper could hold every candidate at once
-- and then hold or mark each. H holds P1's live claim; P2's claim is expired.
BEGIN;
INSERT INTO public.posts (id, creator_id, type, title, cover_url, media_url, trailer_url, slides, video_normalized)
VALUES ('00000000-0000-4000-8000-000000000104', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Video', 'Malindi',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/104-cover.jpg', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/104.mp4',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/104.mp4', '{}', false);
SELECT zz.as_service();
SELECT zz.ok(zz.code($$INSERT INTO public.video_normalization_claims (post_id, claimed_by, source_duration_ms, expires_at)
                       VALUES ('00000000-0000-4000-8000-000000000104', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 15000,
                               now() + interval '10 minutes')$$) = '23505',
             'T7 a helper who holds a live claim gets no second one (23505)');
SELECT zz.ok(zz.code($$INSERT INTO public.video_normalization_claims (post_id, claimed_by, source_duration_ms, expires_at)
                       VALUES ('00000000-0000-4000-8000-000000000104', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 15000,
                               now() + interval '10 minutes')$$) = 'none',
             'T7 ... another helper does');
DELETE FROM public.video_normalization_claims WHERE post_id = '00000000-0000-4000-8000-000000000104';
UPDATE public.video_normalization_claims SET expires_at = now() - interval '1 second'
 WHERE post_id = '00000000-0000-4000-8000-000000000101';
SELECT zz.ok(zz.code($$INSERT INTO public.video_normalization_claims (post_id, claimed_by, source_duration_ms, expires_at)
                       VALUES ('00000000-0000-4000-8000-000000000104', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 15000,
                               now() + interval '10 minutes')$$) = 'none',
             'T7 ... and once H''s claim has expired (or was released), H gets the next one');
ROLLBACK;
-- The queue's holds (review R1): the server's only.
BEGIN;
SELECT zz.as_user('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
SELECT zz.ok(zz.code('SELECT count(*) FROM public.video_normalization_holds') = '42501'
             AND zz.code($$INSERT INTO public.video_normalization_holds (post_id, reason, hold_until)
                           VALUES ('00000000-0000-4000-8000-000000000101', 'refused', now())$$) = '42501'
             AND zz.code($$DELETE FROM public.video_normalization_holds$$) = '42501',
             'T7 a helper can neither read, add nor clear a hold (no one lifts a hold on a post they want)');
SELECT zz.as_anon();
SELECT zz.ok(zz.code('SELECT count(*) FROM public.video_normalization_holds') = '42501', 'T7 nor can a visitor');
SELECT zz.as_service();
SELECT zz.ok(zz.code($$INSERT INTO public.video_normalization_holds (post_id, reason, refusals, hold_until)
                       VALUES ('00000000-0000-4000-8000-000000000101', 'refused', 1, now() + interval '1 hour')
                       ON CONFLICT (post_id) DO UPDATE SET refusals = EXCLUDED.refusals$$) = 'none',
             'T7 the server holds a post');
SELECT zz.ok(zz.code($$UPDATE public.video_normalization_holds SET reason = 'bored'$$) = '23514'
             AND zz.code($$UPDATE public.video_normalization_holds SET refusals = -1$$) = '23514',
             'T7 ... with a known reason and a count that can''t go below 0');
DELETE FROM public.posts WHERE id = '00000000-0000-4000-8000-000000000101';
SELECT zz.ok((SELECT count(*) FROM public.video_normalization_holds) = 0, 'T7 ... and the hold goes with its post');
ROLLBACK;

-- T8 The sign-in throttle (CR-S1). ------------------------------------------------------------------
BEGIN;
SELECT zz.as_anon();
SELECT zz.ok(zz.code('SELECT count(*) FROM public.sign_in_attempts') = '42501'
             AND zz.code($$INSERT INTO public.sign_in_attempts (subject_hash, ip_hash) VALUES (repeat('0a', 16), 'unknown')$$) = '42501',
             'T8 a visitor can neither read nor write sign_in_attempts');
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok(zz.code('SELECT count(*) FROM public.sign_in_attempts') = '42501'
             AND zz.code($$DELETE FROM public.sign_in_attempts$$) = '42501',
             'T8 nor can a signed-in user (no one clears their own failures)');
SELECT zz.as_service();
SELECT zz.ok(zz.code($$INSERT INTO public.sign_in_attempts (subject_hash, ip_hash) VALUES (repeat('0a', 16), repeat('1b', 16))$$) = 'none'
             AND zz.code($$INSERT INTO public.sign_in_attempts (subject_hash, ip_hash) VALUES (repeat('0a', 16), 'unknown')$$) = 'none',
             'T8 the server records attempts by keyed hashes');
SELECT zz.ok(zz.code($$INSERT INTO public.sign_in_attempts (subject_hash, ip_hash) VALUES (repeat('0a', 16), '197.248.0.1')$$) = '23514'
             AND zz.code($$INSERT INTO public.sign_in_attempts (subject_hash, ip_hash) VALUES ('iam_ian', 'unknown')$$) = '23514'
             AND zz.code($$INSERT INTO public.sign_in_attempts (subject_hash, ip_hash) VALUES ('someone@example.com', 'unknown')$$) = '23514',
             'T8 ... and never a raw address, handle or email');
SELECT zz.ok((SELECT succeeded FROM public.sign_in_attempts LIMIT 1) IS FALSE, 'T8 an attempt starts as a failure');
ROLLBACK;
