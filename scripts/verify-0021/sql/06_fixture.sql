-- Creators, their posts and their files. Committed: every scenario after 0021 rolls back to this.
--   A  aaaaaaaa-...  Amina, the creator who delivers
--   B  bbbbbbbb-...  another creator (a community helper's folder, someone else's files)
--   S  55555555-...  a suspended creator
-- Booking 1 (SS-11111111), booking 2 (SS-22222222): SokoSauti's; only their ids are stored here.
INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'amina@example.com'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'baraka@example.com'),
  ('55555555-5555-4555-8555-555555555555', 'suspended@example.com');
INSERT INTO public.profiles (id, handle, display_name)
SELECT u.id, split_part(u.email, '@', 1), initcap(split_part(u.email, '@', 1)) FROM auth.users u
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.account_suspensions (user_id, reason)
VALUES ('55555555-5555-4555-8555-555555555555', 'fixture');

-- A's posts: an organic carousel (p02), a video whose trailer a helper normalised into B's folder
-- (p04), a reel the normaliser hasn't reached (p05), a video pointing at B's file (p06); B's own
-- post (p10).
INSERT INTO public.posts (id, creator_id, type, title, cover_url, media_url, trailer_url, slides, video_normalized) VALUES
  ('00000000-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Photo', 'Market day',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-a.jpg', NULL, NULL,
   ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-a.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-b.jpg'], true),
  ('00000000-0000-4000-8000-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Video', 'Lamu sunset',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/4-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/4.mp4',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/1700000000000-norm.mp4', '{}', true),
  ('00000000-0000-4000-8000-000000000005', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Reel', 'Chai',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5.mov',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/5.mov', '{}', false),
  ('00000000-0000-4000-8000-000000000006', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Video', 'Borrowed',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/x.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/6.mp4',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/6.mp4', '{}', true),
  ('00000000-0000-4000-8000-000000000010', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Photo', 'Baraka',
   'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/10.jpg', NULL, NULL, '{}', true);

-- Their objects in creator-media (the storage policies are checked against these).
INSERT INTO storage.buckets (id, name, public) VALUES ('creator-media', 'creator-media', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.objects (bucket_id, name, owner)
SELECT 'creator-media', n, split_part(n, '/', 1)::uuid FROM unnest(ARRAY[
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/1.mp4',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-a.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/2-b.jpg',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/loose.jpg',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/10.jpg']) n;
