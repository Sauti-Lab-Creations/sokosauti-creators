-- The posts and payouts D7 is about, on top of verify-0021's creators (A, B and the suspended S) and
-- verify-0023's posts for booking K1 (P7 live and approved, P8 approved and deleted, P9 withdrawn).
-- Committed after 0021 and 0023 and before 0026: every scenario after 0026 rolls back to this.
--
-- The escrow rows as the payout pushes left them (collab_escrow_state, keyed by SokoSauti's booking id):
--   K1 1111...  paid; one push, receipt email sent with it (updated_at = receipt_sent_at)
--   K2 2222...  paid; a later push after the receipt (updated_at after receipt_sent_at)
--   K3 3333...  paid; no receipt email (an internal address: receipt_sent_at NULL), 15 Sep 2025
--   K4 4444...  processing
--   K7 7777...  reversed after a receipt
--   SS-88888888  a paid row keyed by its campaign code only (an older sender)
-- The posts, all A's, approved and deleted by A, with the withdraw confirmed:
--   P11  reel, K2, approved 1 Jun 2025: kept for the brand until 12 months after K2's payout
--   P12  photo, K3, its approval never reached this app (reviewed_at NULL), withdraw confirmed
--        1 Oct 2025: the window ran from then to 1 Oct 2026, so 0026 releases it
--   P13  video, K4, approved 1 Jan 2024: no payout yet, kept
--   P14  reel, K7, approved 1 Jan 2024: payout reversed, kept
SET client_min_messages = warning;
CREATE TEMP TABLE ids AS SELECT 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid AS a;

INSERT INTO public.collab_escrow_state (booking_id, escrow_status, payout_status, receipt_sent_at, updated_at, creator_id) VALUES
  ('11111111-1111-4111-8111-111111111111', 'released', 'paid', '2026-10-30 12:00:00+00', '2026-10-30 12:00:00+00', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('22222222-2222-4222-8222-222222222222', 'released', 'paid', '2026-10-20 09:00:00+00', '2026-10-31 09:00:00+00', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('33333333-3333-4333-8333-333333333333', 'released', 'paid', NULL, '2025-09-15 10:00:00+00', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('44444444-4444-4444-8444-444444444444', 'released', 'processing', NULL, '2026-10-01 10:00:00+00', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('77777777-7777-4777-8777-777777777777', 'released', 'reversed', '2024-03-01 10:00:00+00', '2024-03-05 10:00:00+00', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('SS-88888888', 'released', 'paid', '2024-01-01 10:00:00+00', '2024-01-01 10:00:00+00', NULL);

SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000011', 'creator_id', a, 'type', 'Reel',
                     'title', 'Mango reel', 'cover_url', a::text || '/11-cover.jpg',
                     'media_url', a::text || '/11.mp4', 'trailer_url', a::text || '/11.mp4'),
  '22222222-2222-4222-8222-222222222222', 'SS-22222222', 'reel', NULL, 'Kilimo Fresh Ltd',
  'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'kilimofresh', NULL, '2025-06-30 23:59:59+00') FROM ids;
SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000012', 'creator_id', a, 'type', 'Photo',
                     'title', 'Avocado', 'cover_url', a::text || '/12.jpg',
                     'slides', jsonb_build_array(a::text || '/12.jpg')),
  '33333333-3333-4333-8333-333333333333', 'SS-33333333', 'photo', NULL, 'Kilimo Fresh Ltd',
  'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'kilimofresh', NULL, '2025-09-30 23:59:59+00') FROM ids;
SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000013', 'creator_id', a, 'type', 'Video',
                     'title', 'Farm tour', 'cover_url', a::text || '/13-cover.jpg',
                     'media_url', a::text || '/13.mp4', 'trailer_url', a::text || '/13.mp4'),
  '44444444-4444-4444-8444-444444444444', 'SS-44444444', 'video', NULL, 'Kilimo Fresh Ltd',
  'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'kilimofresh', NULL, '2024-01-31 23:59:59+00') FROM ids;
SELECT public.create_booked_post(
  jsonb_build_object('id', '00000000-0000-4000-8000-000000000014', 'creator_id', a, 'type', 'Reel',
                     'title', 'Harvest', 'cover_url', a::text || '/14-cover.jpg',
                     'media_url', a::text || '/14.mp4', 'trailer_url', a::text || '/14.mp4'),
  '77777777-7777-4777-8777-777777777777', 'SS-77777777', 'reel', NULL, 'Kilimo Fresh Ltd',
  'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'kilimofresh', NULL, '2024-01-31 23:59:59+00') FROM ids;

UPDATE public.post_bookings
   SET delivery_status = 'delivered', review_status = 'approved', delivered_at = '2025-05-30 10:00:00+00',
       deliverable_id = 'd1d1d1d1-0011-4d11-8d11-d1d1d1d1d1d1', reviewed_at = '2025-06-01 10:00:00+00',
       booking_state = 'paid', paid_at = '2025-07-01 10:00:00+00', removed_reason = 'creator'
 WHERE post_id = '00000000-0000-4000-8000-000000000011';
UPDATE public.post_bookings
   SET delivery_status = 'delivered', review_status = 'approved', delivered_at = '2025-09-01 10:00:00+00',
       deliverable_id = 'd1d1d1d1-0012-4d12-8d12-d1d1d1d1d1d1', reviewed_at = NULL,
       booking_state = 'paid', paid_at = '2025-09-10 10:00:00+00', removed_reason = 'creator'
 WHERE post_id = '00000000-0000-4000-8000-000000000012';
UPDATE public.post_bookings
   SET delivery_status = 'delivered', review_status = 'approved', delivered_at = '2023-12-30 10:00:00+00',
       deliverable_id = 'd1d1d1d1-0013-4d13-8d13-d1d1d1d1d1d1', reviewed_at = '2024-01-01 10:00:00+00',
       booking_state = 'paid', paid_at = '2024-01-05 10:00:00+00', removed_reason = 'creator'
 WHERE post_id = '00000000-0000-4000-8000-000000000013';
UPDATE public.post_bookings
   SET delivery_status = 'delivered', review_status = 'launched', delivered_at = '2023-12-30 10:00:00+00',
       deliverable_id = 'd1d1d1d1-0014-4d14-8d14-d1d1d1d1d1d1', reviewed_at = '2024-01-01 10:00:00+00',
       booking_state = 'paid', paid_at = '2024-01-05 10:00:00+00', removed_reason = 'creator'
 WHERE post_id = '00000000-0000-4000-8000-000000000014';
-- deletePost's path: the service role deletes; the trigger stamps removed_at. The withdraw reached SokoSauti.
DELETE FROM public.posts WHERE id IN ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000012',
                                      '00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000014');
UPDATE public.post_bookings SET notice_sent_at = '2025-07-01 10:00:00+00' WHERE post_id = '00000000-0000-4000-8000-000000000011';
UPDATE public.post_bookings SET notice_sent_at = '2025-10-01 10:00:00+00' WHERE post_id = '00000000-0000-4000-8000-000000000012';
UPDATE public.post_bookings SET notice_sent_at = '2024-02-01 10:00:00+00'
 WHERE post_id IN ('00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000014');

INSERT INTO storage.objects (bucket_id, name, owner)
SELECT 'creator-media', n, split_part(n, '/', 1)::uuid FROM unnest(ARRAY[
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11.mp4',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12.jpg',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/13-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/13.mp4',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/14-cover.jpg', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/14.mp4']) n
ON CONFLICT DO NOTHING;
