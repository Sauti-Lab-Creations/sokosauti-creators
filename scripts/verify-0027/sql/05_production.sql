-- What 0027 changes, as production had it on 3 Nov 2026 (read-only reads of the live pg_policies,
-- information_schema.role_table_grants, pg_proc ACLs and storage policies). The local build from the
-- repo's migrations must match it before 0027 is applied, or this stops: 0027 is then proven against
-- production's state, not only the repo's.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

-- The chat policies, word for word as pg_policies printed them live.
CREATE TEMP TABLE live_policies (tbl text, pol text, cmd text, qual text, chk text);
INSERT INTO live_policies VALUES
  ('conversation_participants', 'participants_delete_own', 'DELETE', '(user_id = auth.uid())', NULL),
  ('conversation_participants', 'participants_insert', 'INSERT', NULL,
   E'((user_id = auth.uid()) OR (EXISTS ( SELECT 1\n   FROM conversations c\n  WHERE ((c.id = conversation_participants.conversation_id) AND (c.created_by = auth.uid())))))'),
  ('conversation_participants', 'participants_select_member', 'SELECT', 'is_conversation_member(conversation_id, auth.uid())', NULL),
  ('conversation_participants', 'participants_update_own', 'UPDATE', '(user_id = auth.uid())', '(user_id = auth.uid())'),
  ('conversations', 'conversations_insert_own', 'INSERT', NULL, '(created_by = auth.uid())'),
  ('conversations', 'conversations_select_member', 'SELECT', '(is_conversation_member(id, auth.uid()) OR (created_by = auth.uid()))', NULL),
  ('conversations', 'conversations_update_member', 'UPDATE', 'is_conversation_member(id, auth.uid())', 'is_conversation_member(id, auth.uid())'),
  ('messages', 'messages_insert_member', 'INSERT', NULL, '((sender_id = auth.uid()) AND is_conversation_member(conversation_id, auth.uid()))'),
  ('messages', 'messages_select_member', 'SELECT', 'is_conversation_member(conversation_id, auth.uid())', NULL);

SELECT zz.ok(NOT EXISTS (
  (SELECT tbl, pol, cmd, qual, chk FROM live_policies)
  EXCEPT
  (SELECT tablename::text, policyname::text, cmd, qual, with_check FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('conversations', 'conversation_participants', 'messages')))
  AND (SELECT count(*) FROM pg_policies WHERE schemaname = 'public'
         AND tablename IN ('conversations', 'conversation_participants', 'messages')) = 9
  AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename IN ('conversations', 'conversation_participants', 'messages') AND roles <> '{authenticated}'),
  'P0 the nine chat policies, all TO authenticated, exactly as production has them');

-- Supabase's default table grants: anon and authenticated hold every privilege on the chat tables and
-- the claims (production's role_table_grants), and RLS is on.
SELECT zz.ok(bool_and(has_table_privilege(r, t, p)), 'P0 anon and authenticated hold ' || p || ' on the chat tables and the claims')
  FROM unnest(ARRAY['anon', 'authenticated']) r,
       unnest(ARRAY['public.conversations', 'public.conversation_participants', 'public.messages',
                    'public.video_normalization_claims']) t,
       unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
 GROUP BY p ORDER BY p;
SELECT zz.ok(bool_and(c.relrowsecurity), 'P0 RLS is on for the chat tables and the claims')
  FROM pg_class c WHERE c.oid IN ('public.conversations'::regclass, 'public.conversation_participants'::regclass,
                                  'public.messages'::regclass, 'public.video_normalization_claims'::regclass);
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'video_normalization_claims'),
             'P0 the claims have no policy (service role only)');

-- The SECURITY DEFINER functions a signed-in user can run, with production's ACLs.
CREATE TEMP TABLE live_fns (fn text);
INSERT INTO live_fns VALUES
  ('approved_verified_count()'), ('beta50_slots_remaining()'), ('has_follow_link(uuid,uuid)'),
  ('has_role(uuid,app_role)'), ('increment_post_views(uuid)'), ('increment_post_views(uuid,text)'),
  ('is_booked_media(text)'), ('is_conversation_member(uuid,uuid)'), ('is_handle_available(text)'),
  ('is_suspended(uuid)'), ('request_verification(uuid)'), ('settle_my_premium()');
SELECT zz.ok(
  (SELECT array_agg(fn ORDER BY fn) FROM live_fns) =
  (SELECT array_agg(replace(regexp_replace(p.oid::regprocedure::text, '^public\.', ''), ' ', '')
                    ORDER BY replace(regexp_replace(p.oid::regprocedure::text, '^public\.', ''), ' ', ''))
     FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
      AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))),
  'P0 the twelve SECURITY DEFINER functions a signed-in user can run, as in production');
SELECT zz.ok(NOT bool_or(has_function_privilege('anon', p.oid, 'EXECUTE')),
             'P0 anon runs none of them (production: no anon entry in any of their ACLs)')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
   AND replace(regexp_replace(p.oid::regprocedure::text, '^public\.', ''), ' ', '') IN (SELECT fn FROM live_fns);
SELECT zz.ok(EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.request_verification(uuid)'::regprocedure
                      AND prosecdef AND proconfig = '{search_path=public}' AND prosrc LIKE '%verified = true, verification_status = ''approved''%'),
             'P0 request_verification is the live body (SECURITY DEFINER, search_path=public, flips verified)');

-- Storage: the 13 policies on storage.objects production has, none naming another bucket than
-- creator-media; the chat tables are in supabase_realtime.
SELECT zz.ok((SELECT array_agg(policyname::text ORDER BY policyname) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects')
             = ARRAY['avatars delete own', 'avatars read public', 'avatars update own', 'avatars upload own',
                     'booked_media_no_delete', 'booked_media_no_update', 'creator_media_delete_own',
                     'creator_media_insert_own', 'creator_media_read_own', 'creator_media_update_own',
                     'suspended_no_delete', 'suspended_no_update', 'suspended_no_upload'],
             'P0 the 13 storage.objects policies production has');
SELECT zz.ok((SELECT count(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
               AND schemaname = 'public' AND tablename IN ('messages', 'conversations', 'conversation_participants')) = 3,
             'P0 messages, conversations and conversation_participants are published to realtime');
SELECT zz.ok(to_regclass('public.sign_in_attempts') IS NULL AND NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'normalize-staging'),
             'P0 no sign_in_attempts table and no normalize-staging bucket yet');
