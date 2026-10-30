-- The booked posts 0023 copies from, on top of verify-0021's fixture (creators A, B and the suspended
-- S). Committed after 0021 is applied: every scenario after 0023 rolls back to this.
--   P7  A's reel for booking K1, delivered and approved (deliverable D7): live.
--   P8  A's two-photo carousel for booking K1, approved (D8), then deleted by A; SokoSauti confirmed
--       the withdraw, so only the brand's copy keeps its files frozen.
--   P9  A's photo for booking K1, sent back and deleted by A (withdrawn): released as before.
-- The brand is SokoSauti user C1; SokoSauti's ad file ids are E7 and E8.
SET client_min_messages = warning;
CREATE TEMP TABLE ids AS SELECT
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid AS a,
  '11111111-1111-4111-8111-111111111111'::uuid AS k1;

SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000007', 'creator_id', a, 'type', 'Reel',
                     'title', 'Kilimo reel', 'cover_url', a::text || '/7-cover.jpg',
                     'media_url', a::text || '/7.mp4', 'trailer_url', a::text || '/7.mp4'),
  k1, 'SS-11111111', 'reel', NULL, 'Kilimo Fresh Ltd', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
  'kilimofresh', NULL, '2026-11-30 23:59:59+00') FROM ids;
SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000008', 'creator_id', a, 'type', 'Photo',
                     'title', 'Kilimo market', 'cover_url', a::text || '/8-a.jpg',
                     'slides', jsonb_build_array(a::text || '/8-a.jpg', a::text || '/8-b.jpg')),
  k1, 'SS-11111111', 'photo', NULL, 'Kilimo Fresh Ltd', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
  'kilimofresh', NULL, '2026-11-30 23:59:59+00') FROM ids;
SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000009', 'creator_id', a, 'type', 'Photo',
                     'title', 'Kilimo sent back', 'cover_url', a::text || '/9.jpg',
                     'slides', jsonb_build_array(a::text || '/9.jpg')),
  k1, 'SS-11111111', 'photo', NULL, 'Kilimo Fresh Ltd', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1',
  'kilimofresh', NULL, '2026-11-30 23:59:59+00') FROM ids;

UPDATE public.post_bookings SET delivery_status = 'delivered', review_status = 'approved',
       deliverable_id = 'd7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7', delivered_at = now(), reviewed_at = now()
 WHERE post_id = '00000000-0000-4000-8000-000000000007';
UPDATE public.post_bookings SET delivery_status = 'delivered', review_status = 'approved',
       deliverable_id = 'd8d8d8d8-d8d8-4d8d-8d8d-d8d8d8d8d8d8', delivered_at = now(), reviewed_at = now(),
       booking_state = 'paid', paid_at = now(), removed_reason = 'creator'
 WHERE post_id = '00000000-0000-4000-8000-000000000008';
UPDATE public.post_bookings SET delivery_status = 'withdrawn', review_status = 'withdrawn',
       deliverable_id = 'd9d9d9d9-d9d9-4d9d-8d9d-d9d9d9d9d9d9', delivered_at = now(), removed_reason = 'creator'
 WHERE post_id = '00000000-0000-4000-8000-000000000009';
-- deletePost's path: the service role deletes; the trigger stamps removed_at. The withdraw reached SokoSauti.
DELETE FROM public.posts WHERE id IN ('00000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000009');
UPDATE public.post_bookings SET notice_sent_at = now()
 WHERE post_id IN ('00000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000009');

INSERT INTO storage.objects (bucket_id, name, owner)
SELECT 'creator-media', n, split_part(n, '/', 1)::uuid FROM unnest(ARRAY[
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7.mp4',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-b.jpg',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/9.jpg']) n
ON CONFLICT DO NOTHING;
