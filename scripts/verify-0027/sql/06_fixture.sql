-- verify-0027's people, chats, posts and claims. Committed: every scenario rolls back to this.
--   A   aaaaaaaa-...  Amina, a creator; she started chat C1 with B and chat C2 with the brand BR
--   B   bbbbbbbb-...  Baraka, a creator Amina follows
--   S   cccccccc-...  a stranger: a new account in no chat, following nobody
--   BR  dddddddd-...  a SokoSauti brand (brand_identities), in C2
--   H   eeeeeeee-...  a Premium community helper
--   SU  55555555-...  a suspended account
--   C1  11111111-...  direct chat A-B, three messages
--   C2  22222222-...  brand chat A-BR, two messages (one relayed from SokoSauti, external_id ss:...)
--   G1  33333333-...  a group A-B (made by the service role; nothing in the app makes one yet)
--   P1  00000000-...0101  A's un-normalised video; H holds a live claim on it (token T1)
--   P2  00000000-...0102  B's un-normalised reel; H's claim on it has expired (token T2)
INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'amina@example.com'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'baraka@example.com'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'stranger@example.com'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'brand@example.com'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'helper@example.com'),
  ('55555555-5555-4555-8555-555555555555', 'suspended@example.com');
INSERT INTO public.profiles (id, handle, display_name)
SELECT u.id, split_part(u.email, '@', 1), initcap(split_part(u.email, '@', 1)) FROM auth.users u
ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_premium = true WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
INSERT INTO public.account_suspensions (user_id, reason)
VALUES ('55555555-5555-4555-8555-555555555555', 'fixture') ON CONFLICT DO NOTHING;
INSERT INTO public.brand_identities (user_id, sokosauti_brand_user_id, brand_username, business_name)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'ss-brand-1', 'acme', 'Acme');
INSERT INTO public.user_roles (user_id, role) VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'brand');
INSERT INTO public.follows (follower_id, following_id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

INSERT INTO public.conversations (id, is_group, title, created_by, created_at, last_message_at) VALUES
  ('11111111-1111-4111-8111-111111111111', false, NULL, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-10-01 10:00+00', '2026-10-01 10:03+00'),
  ('22222222-2222-4222-8222-222222222222', false, NULL, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-10-02 10:00+00', '2026-10-02 10:02+00'),
  ('33333333-3333-4333-8333-333333333333', true, 'Crew', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-10-03 10:00+00', '2026-10-03 10:00+00');
INSERT INTO public.conversation_participants (conversation_id, user_id, joined_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-10-01 10:00+00'),
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '2026-10-01 10:00+00'),
  ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-10-02 10:00+00'),
  ('22222222-2222-4222-8222-222222222222', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '2026-10-02 10:00+00'),
  ('33333333-3333-4333-8333-333333333333', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-10-03 10:00+00'),
  ('33333333-3333-4333-8333-333333333333', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '2026-10-03 10:00+00');
INSERT INTO public.messages (id, conversation_id, sender_id, body, created_at, external_id) VALUES
  ('a1000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'one', '2026-10-01 10:01+00', NULL),
  ('a1000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'two', '2026-10-01 10:02+00', NULL),
  ('a1000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'three', '2026-10-01 10:03+00', NULL),
  ('a2000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'hello brand', '2026-10-02 10:01+00', NULL),
  ('a2000000-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'hello creator', '2026-10-02 10:02+00', 'ss:msg-1');

INSERT INTO public.posts (id, creator_id, type, title, cover_url, media_url, trailer_url, slides, video_normalized) VALUES
  ('00000000-0000-4000-8000-000000000101', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Video', 'Lamu',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/101-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/101.mp4',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/101.mp4', '{}', false),
  ('00000000-0000-4000-8000-000000000102', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Reel', 'Chai',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/102-cover.jpg', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/102.mp4',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/102.mp4', '{}', false);
INSERT INTO public.video_normalization_claims (post_id, claimed_by, claim_token, source_size, expires_at) VALUES
  ('00000000-0000-4000-8000-000000000101', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
   'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1', 1000000, now() + interval '1 day'),
  ('00000000-0000-4000-8000-000000000102', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
   'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2', 1000000, now() - interval '1 minute');

INSERT INTO storage.buckets (id, name, public) VALUES ('creator-media', 'creator-media', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.objects (bucket_id, name, owner) VALUES
  ('creator-media', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/101.mp4', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('creator-media', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/102.mp4', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
