-- 0026's helpers (beside verify-0021's zz helpers and verify-0023's take23).

-- The rows a re-run must not change: the booked posts, the escrow rows with their payout stamps, the
-- queue and the reports.
CREATE OR REPLACE FUNCTION zz.take26(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  SELECT md5(concat_ws('|',
    (SELECT string_agg(to_jsonb(b)::text, ',' ORDER BY b.post_id) FROM public.post_bookings b),
    (SELECT string_agg(to_jsonb(e)::text, ',' ORDER BY e.booking_id) FROM public.collab_escrow_state e),
    (SELECT string_agg(bucket_id || ':' || path, ',' ORDER BY bucket_id, path) FROM public.storage_cleanup_queue),
    (SELECT string_agg(to_jsonb(r)::text, ',' ORDER BY r.id) FROM public.content_reports r)))
    INTO d;
  INSERT INTO zz.snap VALUES (p_name, d) ON CONFLICT (name) DO UPDATE SET digest = EXCLUDED.digest;
  RETURN d;
END $$;

-- An escrow row as the payout pushes would have left it at another time: the status, and the time this
-- app heard the payment. Written past the stamp trigger (session_replication_role, for the rest of the
-- call only), as a test needs a receipt months ago. Superuser only.
CREATE OR REPLACE FUNCTION zz.set_payout(p_booking text, p_status text, p_paid_at timestamptz,
                                         p_escrow text DEFAULT 'released') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('session_replication_role', 'replica', true);
  INSERT INTO public.collab_escrow_state (booking_id, escrow_status, payout_status, payout_paid_at, updated_at)
  VALUES (p_booking, p_escrow, p_status, p_paid_at, COALESCE(p_paid_at, now()))
  ON CONFLICT (booking_id) DO UPDATE
    SET escrow_status = EXCLUDED.escrow_status, payout_status = EXCLUDED.payout_status,
        payout_paid_at = EXCLUDED.payout_paid_at;
  PERFORM set_config('session_replication_role', 'origin', true);
END $$;
