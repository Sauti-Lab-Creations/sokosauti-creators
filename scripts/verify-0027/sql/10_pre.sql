-- Before 0027 (and again after its rollback): the holes the audit of 3 Nov 2026 reproduced are open
-- here too. Every scenario is rolled back.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

-- H1 (C-1): a stranger who has C1's id adds their own row, then reads, posts and renames.
BEGIN;
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok((SELECT count(*) FROM public.messages WHERE conversation_id = '11111111-1111-4111-8111-111111111111') = 0,
             'H1 the stranger sees none of C1''s messages');
INSERT INTO public.conversation_participants (conversation_id, user_id)
VALUES ('11111111-1111-4111-8111-111111111111', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok((SELECT count(*) FROM public.messages WHERE conversation_id = '11111111-1111-4111-8111-111111111111') = 3,
             'H1 after adding their own row they read all three (the hole)');
INSERT INTO public.messages (conversation_id, sender_id, body)
VALUES ('11111111-1111-4111-8111-111111111111', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'intruder');
SELECT zz.ok(zz.touched($$UPDATE public.conversations SET title = 'taken' WHERE id = '11111111-1111-4111-8111-111111111111'$$) = 1,
             'H1 ... post in it and rename it');
ROLLBACK;

-- H2 (C-2): a stranger opens a group with two accounts they don't follow and posts in it.
BEGIN;
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
INSERT INTO public.conversations (id, is_group, created_by)
VALUES ('99999999-9999-4999-8999-999999999999', true, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
INSERT INTO public.conversation_participants (conversation_id, user_id) VALUES
  ('99999999-9999-4999-8999-999999999999', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('99999999-9999-4999-8999-999999999999', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('99999999-9999-4999-8999-999999999999', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO public.messages (conversation_id, sender_id, body)
VALUES ('99999999-9999-4999-8999-999999999999', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'unfiltered');
SELECT zz.ok((SELECT count(*) FROM public.conversation_participants WHERE conversation_id = '99999999-9999-4999-8999-999999999999') = 3,
             'H2 the stranger made a group with A and B and posted in it (the hole)');
ROLLBACK;

-- H3: a member writes straight through PostgREST: backdated, and holding a SokoSauti message id.
BEGIN;
SELECT zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
SELECT zz.ok(zz.code($$INSERT INTO public.messages (conversation_id, sender_id, body, created_at, external_id)
                       VALUES ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                               'not filtered', '2020-01-01', 'ss:msg-2')$$) = 'none',
             'H3 a member inserts a backdated message with a SokoSauti id, skipping the server (the hole)');
ROLLBACK;

-- H4 (C-8): any signed-in user verifies themselves and asks who is staff.
BEGIN;
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok(public.request_verification('cccccccc-cccc-4ccc-8ccc-cccccccccccc') = 'approved',
             'H4 request_verification(own id) answers approved');
SELECT zz.ok((SELECT verified FROM public.profiles WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
             'H4 ... and the stranger is now verified (the hole)');
SELECT zz.ok(public.has_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'brand') IS TRUE,
             'H4 has_role answers any signed-in user about any account');
ROLLBACK;

-- H7 (attack review ATK-C1): a stranger names a chat's members by asking is_conversation_member about every
-- profile, and is_suspended names the suspended.
BEGIN;
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
SELECT zz.ok((SELECT array_agg(p.handle ORDER BY p.handle) FROM public.profiles p
               WHERE public.is_conversation_member('11111111-1111-4111-8111-111111111111', p.id)) = ARRAY['amina', 'baraka']
             AND (SELECT count(*) FROM public.profiles p WHERE public.is_suspended(p.id)) = 1,
             'H7 is_conversation_member and is_suspended answer a stranger about anyone (the oracle)');
ROLLBACK;

-- H8 (ATK-C3): nothing stops a second direct chat for one pair; H9 (ATK-C4): a session with no profile row
-- inserts itself verified and Premium; H10 (ATK-L1): one helper holds many live claims.
BEGIN;
SELECT zz.as_service();
WITH c AS (INSERT INTO public.conversations (is_group, created_by) VALUES (false, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') RETURNING id)
INSERT INTO public.conversation_participants (conversation_id, user_id)
SELECT c.id, u FROM c, unnest(ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']::uuid[]) u;
SELECT zz.ok((SELECT count(*) FROM public.conversations c WHERE NOT c.is_group
               AND EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id = c.id AND p.user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
               AND EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id = c.id AND p.user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')) = 2,
             'H8 a second direct chat for A and B goes in');
RESET ROLE;
INSERT INTO public.posts (id, creator_id, type, title, cover_url, media_url, trailer_url, slides, video_normalized)
VALUES ('00000000-0000-4000-8000-000000000107', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Video', 'Watamu',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/107-cover.jpg', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/107.mp4',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/107.mp4', '{}', false);
INSERT INTO public.video_normalization_claims (post_id, claimed_by, expires_at)
VALUES ('00000000-0000-4000-8000-000000000107', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', now() + interval '10 minutes');
SELECT zz.ok((SELECT count(*) FROM public.video_normalization_claims
               WHERE claimed_by = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' AND expires_at > now()) = 2,
             'H10 a helper holds a second live claim');
DELETE FROM public.profiles WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
SELECT zz.as_user('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
INSERT INTO public.profiles (id, handle, display_name, verified, is_premium)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'fresh', 'Fresh', true, true);
SELECT zz.ok((SELECT verified AND is_premium FROM public.profiles WHERE id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
             'H9 a session with no profile row inserts itself verified and Premium');
ROLLBACK;

-- H5 (CR-S3): no staging bucket; a helper's upload can only go to their own public folder.
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'normalize-staging'), 'H5 no staging bucket');
SELECT zz.ok(to_regclass('public.sign_in_attempts') IS NULL, 'H6 no sign-in throttle table');
