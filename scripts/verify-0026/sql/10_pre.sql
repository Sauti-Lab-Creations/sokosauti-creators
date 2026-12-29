-- Before 0026: 0023's release step has no rule for an approved post without a brand copy, so every
-- approved post the creator deleted stays frozen, its rights window over or not (D7's "kept
-- indefinitely"), and nothing records when the payout was received.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;
SELECT zz.ok(to_regprocedure('public.release_booked_files_detail(integer)') IS NULL
             AND to_regprocedure('public.booked_rights_end(timestamptz, timestamptz)') IS NULL,
             'P1 no release detail or rights end yet');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.collab_escrow_state'::regclass
                          AND attname = 'payout_paid_at'), 'P1 no payout_paid_at yet');
BEGIN;
SELECT zz.ok(public.release_booked_files(50) = 1, 'P2 0023 releases the withdrawn post (P9) only');
SELECT zz.ok((SELECT bool_and(files_released_at IS NULL) FROM public.post_bookings
               WHERE post_id IN ('00000000-0000-4000-8000-000000000008', '00000000-0000-4000-8000-000000000011',
                                 '00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000013',
                                 '00000000-0000-4000-8000-000000000014')),
             'P2 and keeps every approved deleted post frozen, P12 too (its window ended on 1 Oct 2026)');
SELECT zz.ok(public.is_booked_media('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/12.jpg'), 'P2 P12''s file is frozen');
ROLLBACK;
