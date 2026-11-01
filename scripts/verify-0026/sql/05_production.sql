-- The columns 0026 reads and adds to, as production has them (src/integrations/supabase/types.ts is
-- generated from the live schema). The build from the repo's migrations must match them before 0026 is
-- applied, or this stops. post_bookings and brand_ad_copies are 0021's and 0023's, applied by run.sh.
\pset tuples_only on
\pset format unaligned
SET client_min_messages = warning;

CREATE TEMP TABLE expected26 (tbl text, col text, nullable boolean);
INSERT INTO expected26 VALUES
  ('collab_escrow_state', 'amount', true), ('collab_escrow_state', 'booking_id', false),
  ('collab_escrow_state', 'booking_status', true), ('collab_escrow_state', 'brand_company', true),
  ('collab_escrow_state', 'brand_name', true), ('collab_escrow_state', 'campaign_title', true),
  ('collab_escrow_state', 'can_upload_deliverables', false), ('collab_escrow_state', 'contract_ref', true),
  ('collab_escrow_state', 'creator_id', true), ('collab_escrow_state', 'currency', true),
  ('collab_escrow_state', 'deliverable_state', true), ('collab_escrow_state', 'escrow_id', true),
  ('collab_escrow_state', 'escrow_status', false), ('collab_escrow_state', 'funded_at', true),
  ('collab_escrow_state', 'payout_amount', true), ('collab_escrow_state', 'payout_failure_reason', true),
  ('collab_escrow_state', 'payout_receipt', true), ('collab_escrow_state', 'payout_status', true),
  ('collab_escrow_state', 'rail', true), ('collab_escrow_state', 'raw', true),
  ('collab_escrow_state', 'receipt_sent_at', true), ('collab_escrow_state', 'refunded_at', true),
  ('collab_escrow_state', 'released_at', true), ('collab_escrow_state', 'updated_at', false),
  ('content_reports', 'action_taken', true), ('content_reports', 'admin_note', true),
  ('content_reports', 'authority_reference', true), ('content_reports', 'created_at', false),
  ('content_reports', 'details', true), ('content_reports', 'evidence_copies', false),
  ('content_reports', 'evidence_paths', false), ('content_reports', 'history', false),
  ('content_reports', 'id', false), ('content_reports', 'notified_at', true),
  ('content_reports', 'pending_files', false), ('content_reports', 'reason', false),
  ('content_reports', 'reporter_id', true), ('content_reports', 'reviewed_at', true),
  ('content_reports', 'reviewed_by', true), ('content_reports', 'snapshot', false),
  ('content_reports', 'status', false), ('content_reports', 'takedown_started_at', true),
  ('content_reports', 'target_id', true), ('content_reports', 'target_owner_id', true),
  ('content_reports', 'target_type', false), ('content_reports', 'working_token', true),
  ('content_reports', 'working_until', true);

SELECT zz.ok(NOT EXISTS (
  (SELECT tbl, col, nullable FROM expected26)
  EXCEPT
  (SELECT table_name::text, column_name::text, is_nullable = 'YES' FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('collab_escrow_state', 'content_reports'))),
  'P0 every production column of collab_escrow_state and content_reports, with its nullability');
SELECT zz.ok(NOT EXISTS (
  (SELECT table_name::text, column_name::text FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name IN ('collab_escrow_state', 'content_reports'))
  EXCEPT
  (SELECT tbl, col FROM expected26)),
  'P0 and no other column (no payout_paid_at yet)');
SELECT zz.ok((SELECT data_type FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'collab_escrow_state' AND column_name = 'booking_id') = 'text',
             'P0 collab_escrow_state is keyed by booking_id text');
SELECT zz.ok((SELECT data_type FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'content_reports' AND column_name = 'history') = 'jsonb',
             'P0 content_reports.history is jsonb');
SELECT zz.ok(NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.collab_escrow_state'::regclass AND NOT tgisinternal),
             'P0 no trigger on collab_escrow_state yet');
