-- After 0026. Every scenario runs in a transaction that is rolled back, so the file can run again after
-- a second apply and give the same answers.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
SET TimeZone = 'UTC';
\set A '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'''
\set B '''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'''
\set K1 '''11111111-1111-4111-8111-111111111111'''
\set K2 '''22222222-2222-4222-8222-222222222222'''
\set K3 '''33333333-3333-4333-8333-333333333333'''
\set K4 '''44444444-4444-4444-8444-444444444444'''
\set K7 '''77777777-7777-4777-8777-777777777777'''
\set P7 '''00000000-0000-4000-8000-000000000007'''
\set P8 '''00000000-0000-4000-8000-000000000008'''
\set P9 '''00000000-0000-4000-8000-000000000009'''
\set P11 '''00000000-0000-4000-8000-000000000011'''
\set P12 '''00000000-0000-4000-8000-000000000012'''
\set P13 '''00000000-0000-4000-8000-000000000013'''
\set P14 '''00000000-0000-4000-8000-000000000014'''
\set D12 '''d1d1d1d1-0012-4d12-8d12-d1d1d1d1d1d1'''
\set F7 '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7.mp4'''
\set F8 '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/8-a.jpg'''
\set F9 '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/9.jpg'''
\set F11 '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11.mp4'''
\set F12 '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12.jpg'''
\set E1 '''e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1'''
\set E2 '''e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2'''
\set L1 '''f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1'''
\set L2 '''f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2'''

-- The release reason and the holds of one booked post, and whether it was released.
CREATE OR REPLACE FUNCTION pg_temp.why(p_post uuid, p_now timestamptz DEFAULT now()) RETURNS text
LANGUAGE sql AS $$ SELECT public.booked_release_reason(b, p_now) FROM public.post_bookings b WHERE b.post_id = p_post $$;
CREATE OR REPLACE FUNCTION pg_temp.held(p_post uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT public.booked_files_held(b.post_id, b.creator_id, b.deliverable_id, b.files)
    FROM public.post_bookings b WHERE b.post_id = p_post $$;
CREATE OR REPLACE FUNCTION pg_temp.released(p_post uuid) RETURNS boolean LANGUAGE sql AS $$
  SELECT files_released_at IS NOT NULL FROM public.post_bookings WHERE post_id = p_post $$;
CREATE OR REPLACE FUNCTION pg_temp.queued(p_path text) RETURNS boolean LANGUAGE sql AS $$
  SELECT EXISTS (SELECT 1 FROM public.storage_cleanup_queue WHERE bucket_id = 'creator-media' AND path = p_path) $$;
-- A report as the moderator page leaves it: its actions in history, the last one in action_taken.
CREATE OR REPLACE FUNCTION pg_temp.report(p_reason text, p_status text, p_type text, p_target uuid, p_owner uuid,
                                          p_paths text[] DEFAULT '{}', p_pending text[] DEFAULT '{}',
                                          p_actions text[] DEFAULT '{}') RETURNS uuid
LANGUAGE sql AS $$
  INSERT INTO public.content_reports (target_type, target_id, target_owner_id, reason, status, evidence_paths,
                                      pending_files, action_taken, history)
  VALUES (p_type, p_target, p_owner, p_reason, p_status, p_paths, p_pending, p_actions[cardinality(p_actions)],
          COALESCE((SELECT jsonb_agg(jsonb_build_object('action', a, 'at', now())) FROM unnest(p_actions) a), '[]'::jsonb))
  RETURNING id $$;
-- A Suspend recorded as the moderator page records it (record_report_action, 0018; the moderator doesn't
-- matter to the holds): the report actioned, and a 'suspended' entry in history whose detail starts with
-- the member's id (reports.server.ts: say("suspended", `${owner}: ${detail}`)).
CREATE OR REPLACE FUNCTION pg_temp.suspended(p_report uuid, p_user uuid, p_detail text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.record_report_action(p_report, NULL, 'suspended', '', '', p_user::text || ': ' || p_detail) $$;
-- A brand's copy (brand user C1, booking K3), in a given state, copying from p_sources.
CREATE OR REPLACE FUNCTION pg_temp.copy(p_asset uuid, p_post uuid, p_deliverable uuid, p_sources text[], p_status text)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.brand_ad_copies (asset_id, sokosauti_brand_user_id, creator_id, booking_id, deliverable_id,
                                      source_post_id, media_kind, files, source_paths, status, purged_reason, purged_at)
  VALUES (p_asset, 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          '33333333-3333-4333-8333-333333333333', p_deliverable, p_post, 'image',
          CASE WHEN p_status IN ('purged', 'failed') THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
            'role', 'slide', 'index', 0, 'source', p_sources[1],
            'path', 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1/' || p_asset || '/slide-0-a.jpg')) END,
          p_sources, p_status, CASE WHEN p_status = 'purged' THEN 'expired' END,
          CASE WHEN p_status = 'purged' THEN now() END) $$;
-- P8's approval and withdraw times, for the window tests (the payout is set with zz.set_payout).
CREATE OR REPLACE FUNCTION pg_temp.p8(p_reviewed timestamptz, p_notice timestamptz) RETURNS void LANGUAGE sql AS $$
  UPDATE public.post_bookings SET reviewed_at = p_reviewed, notice_sent_at = p_notice
   WHERE post_id = '00000000-0000-4000-8000-000000000008' $$;

-- 1. What 0026 adds, and who may run it. ----------------------------------------------------------------
SELECT zz.ok((SELECT data_type FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = 'collab_escrow_state' AND column_name = 'payout_paid_at') = 'timestamp with time zone',
             'T1 collab_escrow_state.payout_paid_at is a timestamptz');
SELECT zz.ok((SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.collab_escrow_state'::regclass
               AND tgname = 'stamp_escrow_payout_paid_at' AND tgenabled = 'O') = 1,
             'T1 one enabled stamp trigger on collab_escrow_state');
SELECT zz.ok((SELECT bool_and(p.prosecdef AND p.proconfig::text LIKE '%search_path=public, pg_temp%'
                              AND pg_get_userbyid(p.proowner) = 'postgres')
                FROM pg_proc p WHERE p.oid IN ('public.booked_files_held(uuid, uuid, uuid, text[])'::regprocedure,
                                               'public.booked_release_reason(public.post_bookings, timestamptz)'::regprocedure,
                                               'public.release_booked_files_detail(integer)'::regprocedure,
                                               'public.release_booked_files(integer)'::regprocedure)),
             'T1 the holds, the reason and both release functions are SECURITY DEFINER, owned by postgres, with a fixed search path');
SELECT zz.ok((SELECT provolatile = 'i' AND NOT prosecdef FROM pg_proc
               WHERE oid = 'public.booked_rights_end(timestamptz, timestamptz)'::regprocedure),
             'T1 booked_rights_end is IMMUTABLE and not SECURITY DEFINER');
SELECT zz.ok(pg_get_function_result('public.release_booked_files(integer)'::regprocedure) = 'integer',
             'T1 release_booked_files keeps its signature (an older build calls it)');
SELECT zz.ok(NOT has_function_privilege(r, f, 'EXECUTE'), 'T1 ' || r || ' cannot run ' || f)
  FROM unnest(ARRAY['anon', 'authenticated']) r,
       unnest(ARRAY['public.booked_rights_end(timestamptz, timestamptz)',
                    'public.booked_files_held(uuid, uuid, uuid, text[])',
                    'public.booked_release_reason(public.post_bookings, timestamptz)',
                    'public.release_booked_files_detail(integer)', 'public.release_booked_files(integer)',
                    'public.stamp_escrow_payout_paid_at()']) f;
SELECT zz.ok(has_function_privilege('service_role', 'public.release_booked_files_detail(integer)', 'EXECUTE')
             AND has_function_privilege('service_role', 'public.release_booked_files(integer)', 'EXECUTE'),
             'T1 the service role runs the release');
BEGIN;
DO $$ BEGIN PERFORM zz.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'); END $$;
SELECT zz.ok(zz.raises('SELECT public.release_booked_files_detail(50)') LIKE '42501 %',
             'T1 a signed-in creator cannot run the release');
SELECT zz.ok(zz.raises('SELECT public.booked_rights_end(now(), now())') LIKE '42501 %',
             'T1 nor read a window through it');
ROLLBACK;
BEGIN;
DO $$ BEGIN PERFORM zz.as_service(); END $$;
SELECT zz.ok((public.release_booked_files_detail(50) ->> 'released')::int = 2,
             'T1 the service role runs it (it reads the reports, copies and escrows as their owner)');
ROLLBACK;

-- 2. The payout receipt: rows already paid. --------------------------------------------------------------
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = :K1) = '2026-10-30 12:00:00+00',
             'T2 a paid row gets its push time (updated_at, the receipt email''s time too)');
SELECT zz.ok((SELECT payout_paid_at = '2026-10-31 09:00:00+00' AND updated_at = '2026-10-31 09:00:00+00'
                FROM public.collab_escrow_state WHERE booking_id = :K2),
             'T2 the later of updated_at and receipt_sent_at: never earlier than the paid push (updated_at untouched)');
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = :K3) = '2025-09-15 10:00:00+00',
             'T2 a paid row whose receipt email never went (receipt_sent_at NULL) still gets its time');
SELECT zz.ok((SELECT payout_paid_at IS NULL FROM public.collab_escrow_state WHERE booking_id = :K4)
             AND (SELECT payout_paid_at IS NULL FROM public.collab_escrow_state WHERE booking_id = :K7),
             'T2 a payout processing or reversed has none (a reversed one keeps its receipt email''s time only)');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.collab_escrow_state
                          WHERE (payout_status = 'paid') IS DISTINCT FROM (payout_paid_at IS NOT NULL)),
             'T2 every paid row has a receipt time and no other row has one');

-- 3. The stamp, as the payout pushes reach it. -----------------------------------------------------------
BEGIN;
INSERT INTO public.collab_escrow_state (booking_id, escrow_status, payout_status, payout_paid_at)
VALUES ('99999999-9999-4999-8999-999999999991', 'released', 'paid', '2020-01-01 00:00:00+00'),
       ('99999999-9999-4999-8999-999999999992', 'released', 'processing', '2020-01-01 00:00:00+00');
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = '99999999-9999-4999-8999-999999999991') = now(),
             'T3 a row first stored as paid is stamped now, whatever the writer sent');
SELECT zz.ok((SELECT payout_paid_at IS NULL FROM public.collab_escrow_state WHERE booking_id = '99999999-9999-4999-8999-999999999992'),
             'T3 a row stored as processing gets no stamp, whatever the writer sent');
UPDATE public.collab_escrow_state SET brand_name = 'Kilimo', payout_paid_at = '2020-01-01 00:00:00+00' WHERE booking_id = :K1;
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = :K1) = '2026-10-30 12:00:00+00',
             'T3 nobody moves a stamp: a write of payout_paid_at is ignored');
-- The receiver's upsert (src/lib/directory-collab.server.ts): the latest status overwrites the row.
INSERT INTO public.collab_escrow_state AS e (booking_id, escrow_status, payout_status, updated_at)
VALUES (:K1, 'released', 'paid', now()), (:K4, 'released', 'paid', now()), (:K2, 'released', 'reversed', now())
ON CONFLICT (booking_id) DO UPDATE
  SET escrow_status = EXCLUDED.escrow_status, payout_status = EXCLUDED.payout_status, updated_at = EXCLUDED.updated_at;
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = :K1) = '2026-10-30 12:00:00+00',
             'T3 a repeated paid push keeps the first receipt time');
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = :K4) = now(),
             'T3 processing -> paid: stamped at the push');
SELECT zz.ok((SELECT payout_paid_at IS NULL FROM public.collab_escrow_state WHERE booking_id = :K2),
             'T3 paid -> reversed: the stamp is cleared (D5: a reversal closes the window)');
UPDATE public.collab_escrow_state SET payout_status = 'paid' WHERE booking_id = :K2;
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = :K2) = now(),
             'T3 reversed -> paid again: a new receipt, a new time (never the old one)');
ROLLBACK;
BEGIN;
DO $$ BEGIN PERFORM zz.as_service(); END $$;
INSERT INTO public.collab_escrow_state AS e (booking_id, escrow_status, payout_status, updated_at)
VALUES (:K4, 'released', 'paid', now())
ON CONFLICT (booking_id) DO UPDATE SET payout_status = EXCLUDED.payout_status, updated_at = EXCLUDED.updated_at;
SELECT zz.ok((SELECT payout_paid_at FROM public.collab_escrow_state WHERE booking_id = :K4) = now(),
             'T3 the receiver''s own role (service_role) stamps it too');
ROLLBACK;

-- 4. The window's end. -----------------------------------------------------------------------------------
SELECT zz.ok(public.booked_rights_end(NULL, '2026-01-01 00:00:00+00') IS NULL
             AND public.booked_rights_end('2026-01-01 00:00:00+00', NULL) IS NULL,
             'T4 no window without both the approval and the receipt');
SELECT zz.ok(public.booked_rights_end('2026-03-15 08:30:00+00', '2026-03-01 12:00:00+00') = '2027-03-15 08:30:00+00',
             'T4 12 months from the approval when it came last');
SELECT zz.ok(public.booked_rights_end('2026-01-10 09:00:00+00', '2026-09-01 12:00:00+00') = '2027-09-01 12:00:00+00',
             'T4 12 months from the receipt when the payout came long after the approval');
SELECT zz.ok(public.booked_rights_end('2028-02-29 10:00:00+00', '2028-01-05 08:00:00+00') = '2029-02-28 10:00:00+00',
             'T4 approved on 29 Feb 2028: the window ends on 28 Feb 2029 (as SokoSauti counts it)');
SELECT zz.ok(public.booked_rights_end('2027-06-01 10:00:00+00', '2028-02-29 23:30:00+00') = '2029-02-28 23:30:00+00',
             'T4 paid on 29 Feb 2028: ends on 28 Feb 2029');
SELECT zz.ok(public.booked_rights_end('2027-02-28 10:00:00+00', '2027-02-01 10:00:00+00') = '2028-02-28 10:00:00+00'
             AND public.booked_rights_end('2027-03-01 10:00:00+00', '2027-02-01 10:00:00+00') = '2028-03-01 10:00:00+00',
             'T4 across a leap year: 28 Feb ends on 28 Feb (not 29), 1 Mar on 1 Mar');
SELECT zz.ok(public.booked_rights_end('2026-01-31 10:00:00+00', '2026-01-02 10:00:00+00') = '2027-01-31 10:00:00+00'
             AND public.booked_rights_end('2026-08-31 23:59:59+00', '2026-08-01 10:00:00+00') = '2027-08-31 23:59:59+00',
             'T4 month ends stay month ends');
BEGIN;
SET LOCAL TimeZone = 'America/New_York';
SELECT zz.ok(public.booked_rights_end('2028-02-29 03:00:00+00', '2028-01-01 00:00:00+00') = '2029-02-28 03:00:00+00'
             AND ('2028-02-29 03:00:00+00'::timestamptz + interval '12 months') = '2029-03-01 03:00:00+00',
             'T4 counted in UTC: New York''s session clock would make it 1 Mar, the window still ends 28 Feb');
SET LOCAL TimeZone = 'Pacific/Kiritimati';
SELECT zz.ok(public.booked_rights_end('2028-02-28 20:00:00+00', '2028-01-01 00:00:00+00') = '2029-02-28 20:00:00+00'
             AND ('2028-02-28 20:00:00+00'::timestamptz + interval '12 months') = '2029-02-27 20:00:00+00',
             'T4 and at UTC+14 a day the other way: still 28 Feb 20:00 UTC');
ROLLBACK;

-- 5. Why a post's files may go, at a given moment (the boundaries). -------------------------------------
-- P8: A's carousel for K1, approved and deleted; K1's escrow row says paid.
BEGIN;
SELECT pg_temp.p8('2028-02-29 10:00:00+00', '2028-03-01 10:00:00+00') AS _ \gset
SELECT zz.set_payout(:K1, 'paid', '2028-02-01 09:00:00+00') AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2029-02-28 09:59:59+00') IS NULL, 'T5 leap day: one second before 28 Feb 2029 10:00 UTC, kept');
SELECT zz.ok(pg_temp.why(:P8, '2029-02-28 10:00:00+00') IS NULL, 'T5 leap day: at the end itself, kept (SokoSauti expires after it)');
SELECT zz.ok(pg_temp.why(:P8, '2029-02-28 10:00:01+00') = 'rights_ended', 'T5 leap day: one second after, released');
ROLLBACK;
BEGIN;
SELECT pg_temp.p8('2026-03-15 08:30:00+00', '2026-04-01 10:00:00+00') AS _ \gset
SELECT zz.set_payout(:K1, 'paid', '2026-03-01 12:00:00+00') AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2027-03-15 08:29:59+00') IS NULL
             AND pg_temp.why(:P8, '2027-03-15 08:30:01+00') = 'rights_ended',
             'T5 12 months from the approval: kept one second before, released one second after');
ROLLBACK;
BEGIN;
SELECT pg_temp.p8('2026-01-10 09:00:00+00', '2026-02-01 10:00:00+00') AS _ \gset
SELECT zz.set_payout(:K1, 'paid', '2026-09-01 12:00:00+00') AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2027-01-10 09:00:01+00') IS NULL,
             'T5 payout long after the approval: 12 months after the approval it is still kept');
SELECT zz.ok(pg_temp.why(:P8, '2027-09-01 11:59:59+00') IS NULL
             AND pg_temp.why(:P8, '2027-09-01 12:00:01+00') = 'rights_ended',
             'T5 and goes one second after 12 months from the receipt');
ROLLBACK;
BEGIN;
SELECT pg_temp.p8('2026-11-20 08:00:00+00', '2026-11-25 08:00:00+00') AS _ \gset
SELECT zz.set_payout(:K1, 'paid', '2026-01-05 08:00:00+00') AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2027-01-05 08:00:01+00') IS NULL
             AND pg_temp.why(:P8, '2027-11-20 08:00:01+00') = 'rights_ended',
             'T5 approved long after the payout (owner question Q2): 12 months from the approval');
ROLLBACK;
BEGIN;
SELECT pg_temp.p8(NULL, '2026-05-01 10:00:00+00') AS _ \gset
SELECT zz.set_payout(:K1, 'paid', '2026-02-01 10:00:00+00') AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2027-05-01 09:59:59+00') IS NULL
             AND pg_temp.why(:P8, '2027-05-01 10:00:01+00') = 'rights_ended',
             'T5 an approval this app never heard counts from the confirmed withdraw (always later)');
ROLLBACK;
BEGIN;
SELECT pg_temp.p8('2024-01-01 10:00:00+00', '2024-02-01 10:00:00+00') AS _ \gset
SELECT zz.set_payout(:K1, 'processing', NULL) AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2099-01-01 00:00:00+00') IS NULL, 'T5 no payout received yet: kept, however long ago the approval');
SELECT zz.set_payout(:K1, 'awaiting_payout_account', NULL) AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2099-01-01 00:00:00+00') IS NULL, 'T5 waiting for the payout account: kept');
SELECT zz.set_payout(:K1, 'reversed', NULL) AS _ \gset
SELECT zz.ok(pg_temp.why(:P8, '2099-01-01 00:00:00+00') IS NULL, 'T5 a reversed payout: kept (no window)');
UPDATE public.collab_escrow_state SET payout_status = 'paid' WHERE booking_id = :K1;
SELECT zz.ok(pg_temp.why(:P8, now() + interval '12 months' - interval '1 second') IS NULL
             AND pg_temp.why(:P8, now() + interval '13 months') = 'rights_ended',
             'T5 paid again: the window runs 12 months from the new receipt');
DELETE FROM public.collab_escrow_state WHERE booking_id = :K1;
SELECT zz.ok(pg_temp.why(:P8, '2099-01-01 00:00:00+00') IS NULL, 'T5 no escrow row here at all: kept');
INSERT INTO public.collab_escrow_state (booking_id, escrow_status, payout_status) VALUES ('SS-11111111', 'released', 'paid');
SELECT zz.ok(pg_temp.why(:P8, '2099-01-01 00:00:00+00') IS NULL,
             'T5 a payout row keyed by the campaign code only is not read: kept');
ROLLBACK;

-- 6. The licence ends early. -------------------------------------------------------------------------
BEGIN;
SELECT zz.set_payout(:K1, 'processing', NULL) AS _ \gset
INSERT INTO public.account_suspensions (user_id, reason) VALUES (:A, 'test');
SELECT zz.ok(pg_temp.why(:P8) = 'licence_ended', 'T6 the creator suspended: released, payout or not');
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'licence_ended')::int = 5 AND (:'j'::jsonb ->> 'settled')::int = 1
             AND (:'j'::jsonb ->> 'rights_ended')::int = 0 AND (:'j'::jsonb ->> 'waiting')::int = 0,
             'T6 every approved deleted post of the suspended creator goes (P8, P11 to P14), with the withdrawn P9');
SELECT zz.ok(pg_temp.queued(:F8) AND NOT public.is_booked_media(:F8)
             AND pg_temp.queued('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/13.mp4'),
             'T6 their files are queued and no longer frozen');
SELECT zz.ok(NOT pg_temp.released(:P7) AND public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7.mp4'),
             'T6 a post still up (P7) is not this step''s: the suspension''s takedown removes it');
ROLLBACK;
BEGIN;
UPDATE public.collab_escrow_state SET escrow_status = 'refunded', refunded_at = now() WHERE booking_id = :K1;
SELECT zz.ok((SELECT booking_state FROM public.post_bookings WHERE post_id = :P8) = 'paid'
             AND pg_temp.why(:P8) = 'licence_ended',
             'T6 the brand refunded after the release (the booking stays paid here): released');
ROLLBACK;
BEGIN;
UPDATE public.post_bookings SET booking_state = 'refunded' WHERE post_id = :P8;
SELECT zz.ok(pg_temp.why(:P8) = 'settled', 'T6 a refund before the release settles it as 0021 did');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('violence', 'actioned', 'post', :P8, :A, ARRAY[:F8], '{}', ARRAY['removed']) AS _ \gset
SELECT zz.ok(pg_temp.why(:P8) = 'licence_ended' AND NOT pg_temp.held(:P8),
             'T6 a moderator removed it through a report about it: released (its evidence is copied)');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('violence', 'actioned', 'post', :P8, :A, '{}', '{}', ARRAY['removed', 'reported_to_authorities']) AS _ \gset
SELECT zz.ok(pg_temp.why(:P8) = 'licence_ended', 'T6 a later action on the report does not hide the removal (history)');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('scam', 'actioned', 'post', :P8, :A, '{}', '{}', ARRAY['reported_to_authorities']) AS _ \gset
SELECT pg_temp.report('scam', 'actioned', 'post', :P7, :A, '{}', '{}', ARRAY['removed']) AS _ \gset
SELECT zz.ok(pg_temp.why(:P8) IS NULL, 'T6 an action that removed nothing, or another post''s removal, ends nothing');
ROLLBACK;
BEGIN;
DELETE FROM public.profiles WHERE id = :A;
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM public.post_bookings WHERE creator_id = :A) AND NOT public.is_booked_media(:F12),
             'T6 the creator''s account deleted: the rows go with it (0021), nothing is left frozen');
ROLLBACK;

-- 7. The holds. P12's window ended on 1 Oct 2026, so it is released unless something holds it. ------------
SELECT zz.ok(pg_temp.why(:P12) = 'rights_ended' AND NOT pg_temp.held(:P12), 'T7 P12 is due and held by nothing');
BEGIN;
SELECT pg_temp.report('child_safety', 'actioned', 'post', :P12, :A, ARRAY[:F12], '{}', ARRAY['reported_to_authorities']) AS _ \gset
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok(NOT pg_temp.released(:P12) AND NOT pg_temp.queued(:F12) AND public.is_booked_media(:F12)
             AND (:'j'::jsonb ->> 'held')::int = 1 AND (:'j'::jsonb ->> 'released')::int = 1,
             'T7 child-safety evidence (an actioned report naming the file): held, frozen, counted; P9 goes');
UPDATE public.content_reports SET status = 'dismissed' WHERE target_id = :P12;
SELECT zz.ok(NOT pg_temp.held(:P12), 'T7 once the report is dismissed, it holds nothing');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('scam', 'open', 'conversation', :E2, NULL, ARRAY[:F12]) AS _ \gset
SELECT zz.ok(pg_temp.held(:P12), 'T7 an open report naming the file (its evidence may still be copying): held');
UPDATE public.content_reports SET status = 'actioned', action_taken = 'removed' WHERE target_id = :E2;
SELECT zz.ok(NOT pg_temp.held(:P12), 'T7 the same report, actioned, holds nothing (not child safety)');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('harassment', 'open', 'post', :P12, NULL) AS _ \gset
SELECT zz.ok(pg_temp.held(:P12), 'T7 an open report about the post itself: held');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('impersonation', 'open', 'profile', :A, :A) AS _ \gset
SELECT zz.ok(pg_temp.held(:P12), 'T7 an open report about the creator''s account (a suspension copies every file): held');
UPDATE public.content_reports SET target_id = :B, target_owner_id = :B WHERE target_id = :A;
SELECT zz.ok(NOT pg_temp.held(:P12), 'T7 one about another creator holds nothing of A''s');
ROLLBACK;
BEGIN;
-- A chat report (its owner isn't A) suspending A: the suspension row comes first, the evidence later.
SELECT pg_temp.report('harassment', 'open', 'conversation', :E2, NULL) AS rid \gset
INSERT INTO public.account_suspensions (user_id, report_id, reason) VALUES (:A, :'rid', 'chat report');
SELECT zz.ok(pg_temp.why(:P8) = 'licence_ended' AND pg_temp.held(:P8) AND pg_temp.held(:P12),
             'T7 a suspension still at work (its report open, its evidence copy to come): every file of the creator held');
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'released')::int = 0 AND (:'j'::jsonb ->> 'held')::int = 6,
             'T7 nothing of the creator goes meanwhile (P8, P9, P11 to P14 held)');
SELECT pg_temp.suspended(:'rid', :A, 'suspended, sign-in banned, sessions ended; 7 account files copied to evidence and queued for deletion') AS _ \gset
SELECT zz.ok(NOT pg_temp.held(:P8) AND (public.release_booked_files_detail(50) ->> 'licence_ended')::int = 5,
             'T7 once the report records A''s suspension (its steps done), the licence-ended files go');
ROLLBACK;
-- A Suspend on a report that is already actioned: Remove, then Suspend, on one report about A's live
-- post P7. Not open, so the lease and the history say whether the suspension is still at work.
BEGIN;
SELECT pg_temp.report('violence', 'open', 'post', :P7, :A, ARRAY[:F7]) AS rid \gset
SELECT public.record_report_action(:'rid', NULL, 'removed', '', '', 'post removed, 1 files taken down') AS _ \gset
SELECT public.claim_report_action(:'rid', 180, :L1) AS _ \gset
INSERT INTO public.account_suspensions (user_id, report_id, reason) VALUES (:A, :'rid', 'Report: violence');
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((SELECT status FROM public.content_reports WHERE id = :'rid') = 'actioned'
             AND (:'j'::jsonb ->> 'released')::int = 0 AND (:'j'::jsonb ->> 'held')::int = 6
             AND NOT pg_temp.queued(:F11) AND public.is_booked_media(:F11),
             'T7 Remove, then Suspend on the same (actioned) report: while the Suspend holds the lease, nothing of the creator goes');
SELECT pg_temp.suspended(:'rid', :A, 'suspended, sign-in banned, sessions ended; 7 account files copied to evidence and queued for deletion') AS _ \gset
SELECT zz.ok(pg_temp.held(:P8) AND pg_temp.held(:P12),
             'T7 recorded, but the lease is still held (its last step): still held');
SELECT public.release_report_action(:'rid', :L1) AS _ \gset
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'licence_ended')::int = 5 AND (:'j'::jsonb ->> 'settled')::int = 1
             AND (:'j'::jsonb ->> 'held')::int = 0 AND pg_temp.queued(:F11),
             'T7 recorded and the lease ended: the licence-ended files go (P8, P11 to P14), with P9');
ROLLBACK;
-- Report to authorities, then a Suspend that is cut off; then a repeat that lists the account only in part.
BEGIN;
SELECT pg_temp.report('scam', 'open', 'post', :P7, :A) AS rid \gset
SELECT public.record_report_action(:'rid', NULL, 'reported_to_authorities', '', 'OB-2026-114', '') AS _ \gset
SELECT public.claim_report_action(:'rid', 180, :L1) AS _ \gset
INSERT INTO public.account_suspensions (user_id, report_id, reason) VALUES (:A, :'rid', 'Report: scam');
SELECT zz.ok(pg_temp.held(:P8) AND pg_temp.held(:P12) AND (public.release_booked_files_detail(50) ->> 'released')::int = 0,
             'T7 Report to authorities, then Suspend (actioned report, lease held): every file of the creator held');
UPDATE public.content_reports SET working_until = now() - interval '1 second' WHERE id = :'rid';
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'released')::int = 0 AND (:'j'::jsonb ->> 'held')::int = 6,
             'T7 the Suspend cut off before it recorded itself (its lease ran out): still held');
SELECT public.claim_report_action(:'rid', 180, :L2) AS _ \gset
SELECT pg_temp.suspended(:'rid', :A, 'suspended, sign-in banned, sessions ended; 1000 account files copied to evidence and queued for deletion; the account has more than 20000 files: repeat the suspension steps until this note is gone') AS _ \gset
SELECT public.release_report_action(:'rid', :L2) AS _ \gset
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'released')::int = 0 AND (:'j'::jsonb ->> 'held')::int = 6 AND public.is_booked_media(:F11),
             'T7 a repeat that listed the account only in part ("repeat the suspension steps"): still held');
SELECT public.claim_report_action(:'rid', 180, :L1) AS _ \gset
SELECT pg_temp.suspended(:'rid', :A, 'suspended, sign-in banned, sessions ended; 812 account files copied to evidence and queued for deletion') AS _ \gset
SELECT public.release_report_action(:'rid', :L1) AS _ \gset
SELECT zz.ok((public.release_booked_files_detail(50) ->> 'licence_ended')::int = 5,
             'T7 the next repeat, listed whole (its latest record has no such note): the licence-ended files go');
ROLLBACK;
-- A second member of a chat: B was suspended through the chat report and recorded; A's Suspend runs next.
BEGIN;
SELECT pg_temp.report('harassment', 'open', 'conversation', :E2, NULL) AS rid \gset
INSERT INTO public.account_suspensions (user_id, report_id, reason) VALUES (:B, :'rid', 'chat report');
SELECT pg_temp.suspended(:'rid', :B, 'suspended, sign-in banned, sessions ended; 2 account files copied to evidence and queued for deletion') AS _ \gset
SELECT public.claim_report_action(:'rid', 180, :L1) AS _ \gset
INSERT INTO public.account_suspensions (user_id, report_id, reason) VALUES (:A, :'rid', 'chat report');
SELECT zz.ok(pg_temp.held(:P8) AND pg_temp.held(:P12) AND (public.release_booked_files_detail(50) ->> 'released')::int = 0,
             'T7 a second chat member''s Suspend under the lease: every file of A held');
UPDATE public.content_reports SET working_until = now() - interval '1 second' WHERE id = :'rid';
SELECT zz.ok(pg_temp.held(:P8) AND pg_temp.held(:P12) AND (public.release_booked_files_detail(50) ->> 'released')::int = 0,
             'T7 cut off before it recorded A: still held (B''s record is not A''s)');
SELECT pg_temp.suspended(:'rid', :A, 'suspended, sign-in banned, sessions ended; 7 account files copied to evidence and queued for deletion') AS _ \gset
SELECT zz.ok((public.release_booked_files_detail(50) ->> 'licence_ended')::int = 5,
             'T7 once the report records A''s suspension, A''s licence-ended files go');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('violence', 'actioned', 'profile', :A, :A, '{}', ARRAY[:F12], ARRAY['suspended']) AS _ \gset
SELECT zz.ok(pg_temp.held(:P12), 'T7 evidence a takedown still owes (pending_files): held');
UPDATE public.content_reports SET status = 'dismissed' WHERE target_id = :A;
SELECT zz.ok(NOT pg_temp.held(:P12), 'T7 not by a dismissed report');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy(:E1, :P12, :D12, ARRAY[:F12], 'copying') AS _ \gset
SELECT zz.ok(pg_temp.held(:P12), 'T7 a brand copy being made from the post: held');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy(:E1, NULL, :D12, ARRAY['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/legacy.jpg'], 'copying') AS _ \gset
SELECT zz.ok(pg_temp.held(:P12), 'T7 a copy being made for its delivery (a legacy copy without the post id): held');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy(:E1, NULL, 'd2d2d2d2-d2d2-4d2d-8d2d-d2d2d2d2d2d2', ARRAY[:F12], 'copying') AS _ \gset
SELECT zz.ok(pg_temp.held(:P12), 'T7 any copy being made from one of its files: held');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy(:E1, :P12, :D12, ARRAY[:F12], 'failed') AS _ \gset
SELECT zz.ok(pg_temp.why(:P12) = 'rights_ended' AND NOT pg_temp.held(:P12),
             'T7 a failed copy (no files saved) holds nothing once the window is over');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy(:E1, :P12, :D12, ARRAY[:F12], 'ready') AS _ \gset
SELECT zz.ok(pg_temp.why(:P12) = 'settled', 'T7 a ready copy settles it as 0023 did (the brand has its own file)');
ROLLBACK;
BEGIN;
SELECT pg_temp.copy(:E1, :P12, :D12, ARRAY[:F12], 'purged') AS _ \gset
SELECT zz.ok(pg_temp.why(:P12) = 'settled', 'T7 a purged copy too');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('scam', 'open', 'conversation', :E2, NULL, ARRAY[:F9]) AS _ \gset
SELECT public.release_booked_files(50) AS n \gset
SELECT zz.ok(:n = 1 AND NOT pg_temp.released(:P9) AND NOT pg_temp.queued(:F9) AND pg_temp.released(:P12),
             'T7 the holds keep 0021''s withdrawn post too (P9, named by an open report); P12 goes');
ROLLBACK;
BEGIN;
SELECT pg_temp.report('child_safety', 'actioned', 'post', :P9, :A, ARRAY[:F9], '{}', ARRAY['removed']) AS _ \gset
SELECT zz.ok(pg_temp.why(:P9) = 'settled' AND pg_temp.held(:P9), 'T7 and child-safety evidence of a withdrawn post');
ROLLBACK;

-- 8. Never this step's. ---------------------------------------------------------------------------------
BEGIN;
UPDATE public.post_bookings SET removed_reason = 'moderation' WHERE post_id = :P12;
SELECT zz.ok(pg_temp.why(:P12, '2099-01-01 00:00:00+00') IS NULL, 'T8 a moderator''s removal: never (the takedown cleans it up)');
UPDATE public.post_bookings SET removed_reason = 'child_safety' WHERE post_id = :P12;
SELECT zz.ok(pg_temp.why(:P12, '2099-01-01 00:00:00+00') IS NULL, 'T8 a child-safety removal: never');
ROLLBACK;
BEGIN;
UPDATE public.post_bookings SET notice_sent_at = NULL WHERE post_id = :P12;
SELECT zz.ok(pg_temp.why(:P12, '2099-01-01 00:00:00+00') IS NULL, 'T8 a withdraw SokoSauti hasn''t confirmed: not yet');
ROLLBACK;
-- The unconfirmed withdraw gates every rule, the old ones too (SokoSauti can still approve the post until
-- it stamps the removal): three posts otherwise due now, by D7's window, 0021's withdrawn rule and its 30
-- days after the payment, each with notice_sent_at cleared, then put back.
BEGIN;
CREATE TEMP TABLE notices AS
  SELECT post_id, notice_sent_at FROM public.post_bookings WHERE post_id IN (:P9, :P11, :P12);
SELECT zz.set_payout(:K2, 'paid', '2024-01-05 10:00:00+00') AS _ \gset
UPDATE public.post_bookings SET review_status = 'pending_review', paid_at = now() - interval '31 days' WHERE post_id = :P12;
UPDATE public.post_bookings SET notice_sent_at = NULL WHERE post_id IN (:P9, :P11, :P12);
SELECT zz.ok(pg_temp.why(:P11) IS NULL, 'T8 unconfirmed withdraw: an approved post whose window ended (P11) is not released');
SELECT zz.ok(pg_temp.why(:P9) IS NULL, 'T8 unconfirmed withdraw: nor a withdrawn post (P9, 0021''s rule)');
SELECT zz.ok(pg_temp.why(:P12) IS NULL, 'T8 unconfirmed withdraw: nor a post in review paid 31 days ago (P12, 0021''s 30 days)');
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'released')::int = 0
             AND NOT pg_temp.released(:P9) AND NOT pg_temp.released(:P11) AND NOT pg_temp.released(:P12)
             AND public.is_booked_media(:F11),
             'T8 the step releases none of them while the withdraw is unconfirmed');
UPDATE public.post_bookings b SET notice_sent_at = n.notice_sent_at FROM notices n WHERE b.post_id = n.post_id;
SELECT zz.ok(pg_temp.why(:P11) = 'rights_ended' AND pg_temp.why(:P9) = 'settled' AND pg_temp.why(:P12) = 'settled',
             'T8 the withdraw confirmed again: P11 rights ended, P9 and P12 settled');
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'released')::int = 3 AND (:'j'::jsonb ->> 'settled')::int = 2
             AND (:'j'::jsonb ->> 'rights_ended')::int = 1
             AND pg_temp.released(:P9) AND pg_temp.released(:P11) AND pg_temp.released(:P12) AND pg_temp.queued(:F11),
             'T8 and the step releases each of them');
ROLLBACK;
BEGIN;
UPDATE public.post_bookings SET reviewed_at = '2024-01-01 10:00:00+00' WHERE post_id = :P7;
SELECT zz.set_payout(:K1, 'paid', '2024-01-05 10:00:00+00') AS _ \gset
SELECT zz.ok(pg_temp.why(:P7, '2099-01-01 00:00:00+00') IS NULL AND public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/7.mp4'),
             'T8 a post still up keeps its files, however old its window');
ROLLBACK;
BEGIN;
UPDATE public.post_bookings SET review_status = 'revision_requested', paid_at = now() - interval '29 days' WHERE post_id = :P12;
SELECT zz.ok(pg_temp.why(:P12) IS NULL, 'T8 a sent-back post: D7 does not apply; 0021''s 30 days after the payment do');
UPDATE public.post_bookings SET paid_at = now() - interval '31 days' WHERE post_id = :P12;
SELECT zz.ok(pg_temp.why(:P12) = 'settled', 'T8 and then it goes as before');
UPDATE public.post_bookings SET review_status = 'pending_review', booking_state = 'open', paid_at = NULL WHERE post_id = :P12;
SELECT zz.ok(pg_temp.why(:P12, '2099-01-01 00:00:00+00') IS NULL, 'T8 a post in review on an open booking waits as before');
ROLLBACK;

-- 9. The release step, what it does and what it says. ---------------------------------------------------
BEGIN;
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok(:'j'::jsonb = '{"released": 2, "settled": 1, "licence_ended": 0, "rights_ended": 1, "held": 0, "waiting": 4, "backlog": 0}'::jsonb,
             'T9 the fixture: P9 settled, P12 rights ended; P8, P11, P13 and P14 waiting for the brand');
SELECT zz.ok(pg_temp.released(:P12) AND pg_temp.queued(:F12) AND NOT public.is_booked_media(:F12)
             AND pg_temp.released(:P9) AND pg_temp.queued(:F9),
             'T9 released: files_released_at set, files queued in creator-media, no longer frozen');
SELECT zz.ok((SELECT bool_and(NOT pg_temp.released(p)) FROM unnest(ARRAY[:P8, :P11, :P13, :P14]::uuid[]) p)
             AND public.is_booked_media(:F8),
             'T9 the waiting ones stay frozen');
SELECT public.release_booked_files_detail(50) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'released')::int = 0 AND (:'j'::jsonb ->> 'waiting')::int = 4,
             'T9 a second run releases nothing more (idempotent)');
SELECT zz.ok((SELECT count(*) FROM public.storage_cleanup_queue WHERE path = :F12) = 1, 'T9 each file is queued once');
ROLLBACK;
BEGIN;
SELECT public.release_booked_files_detail(1) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'released')::int = 1 AND (:'j'::jsonb ->> 'backlog')::int = 1
             AND pg_temp.released(:P9) AND NOT pg_temp.released(:P12),
             'T9 at most p_limit a run, oldest removal first; the rest is counted as backlog');
SELECT public.release_booked_files_detail(1) AS j \gset
SELECT zz.ok((:'j'::jsonb ->> 'rights_ended')::int = 1 AND (:'j'::jsonb ->> 'backlog')::int = 0 AND pg_temp.released(:P12),
             'T9 and goes in the next run');
ROLLBACK;
BEGIN;
INSERT INTO public.storage_cleanup_queue (bucket_id, path) VALUES ('creator-media', :F12);
SELECT zz.ok(public.release_booked_files(50) = 2, 'T9 release_booked_files (an older build''s call) runs the same step and answers its count');
SELECT zz.ok((SELECT count(*) FROM public.storage_cleanup_queue WHERE path = :F12) = 1, 'T9 a path already queued stays queued once');
ROLLBACK;
-- The real clock: a window that ended one second ago goes, one that ends in a second stays. No window ends
-- on 29 February (29 Feb + 12 months is 28 Feb), so on that day this pair can't be built.
BEGIN;
SELECT pg_temp.p8('2020-01-01 00:00:00+00', '2020-02-01 00:00:00+00') AS _ \gset
SELECT ((now() - interval '1 second') AT TIME ZONE 'UTC' - interval '12 months') AT TIME ZONE 'UTC' AS paid_before,
       ((now() + interval '1 second') AT TIME ZONE 'UTC' - interval '12 months') AT TIME ZONE 'UTC' AS paid_after,
       to_char((now() - interval '1 second') AT TIME ZONE 'UTC', 'MM-DD') = '02-29'
         OR to_char((now() + interval '1 second') AT TIME ZONE 'UTC', 'MM-DD') = '02-29' AS leap_today \gset
SELECT zz.set_payout(:K1, 'paid', :'paid_after') AS _ \gset
SELECT CASE WHEN :'leap_today'::boolean THEN 'ok   T9 (29 February: no window ends today, skipped)'
            ELSE zz.ok(public.booked_rights_end('2020-01-01 00:00:00+00', :'paid_after') = now() + interval '1 second'
                       AND (public.release_booked_files_detail(50) ->> 'waiting')::int = 4 AND NOT pg_temp.released(:P8),
                       'T9 the window ends one second from now: kept') END;
SELECT zz.set_payout(:K1, 'paid', :'paid_before') AS _ \gset
SELECT CASE WHEN :'leap_today'::boolean THEN 'ok   T9 (29 February: no window ends today, skipped)'
            ELSE zz.ok(public.booked_rights_end('2020-01-01 00:00:00+00', :'paid_before') = now() - interval '1 second'
                       AND (public.release_booked_files_detail(50) ->> 'rights_ended')::int = 1 AND pg_temp.released(:P8)
                       AND pg_temp.queued(:F8),
                       'T9 the window ended one second ago: released') END;
ROLLBACK;
