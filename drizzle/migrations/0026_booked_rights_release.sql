-- 0026: owner decision D7 (30 Oct 2026). The files of an approved booked post that the creator deleted,
-- which the brand never saved to Ad Manager, are kept until the brand's rights window ends, then
-- released for clean-up. Every release also keeps what a report or a copy being made still needs.
--
-- The rights window (owner decision D5, unchanged in licence v2): 12 months from the later of the
-- brand's approval and the creator receiving the payout. It ends early when SokoSauti removes the
-- content for breaking its rules, when the creator's account is suspended or deleted, or when the
-- brand is refunded for the booking. Until 0026, 0021/0023's release step had no rule for an approved
-- post without a brand copy, so its files stayed frozen for ever (a safe superset).
--
--   collab_escrow_state.payout_paid_at   when this app heard that the payout became 'paid' (the
--                                        payout.updated push). The database stamps it
--                                        (stamp_escrow_payout_paid_at), keeps it while the payout stays
--                                        paid, clears it when the payout leaves 'paid' (a reversal), and
--                                        stamps it again on a new payment: SokoSauti's own rule for its
--                                        collab_escrows.payout_paid_at (its 0031), heard a moment later.
--                                        No caller writes it. (0008's receipt_sent_at is the receipt
--                                        email's claim: cleared when no email can go, and kept from the
--                                        first payment, so it can't start a window.) Rows already paid
--                                        get the later of updated_at and receipt_sent_at, never earlier
--                                        than the paid push.
--   booked_rights_end(approved, paid)    the window's end: the later of the two + 12 months, counted in
--                                        UTC as SokoSauti's database counts it (29 Feb + 12 months is
--                                        28 Feb); NULL unless both are known.
--   booked_files_held(...)               the holds every release keeps, as create-v3's clean-up and
--                                        0017 keep them: a child-safety report that isn't dismissed and
--                                        names a file; an open report that names a file, is about the
--                                        post, or is about anything of the creator's (a suspension copies
--                                        every file of the account); a suspension of the creator whose
--                                        report is open or leased, has not recorded it yet, or last
--                                        recorded it with "repeat the suspension steps" (its evidence
--                                        copy may be still to come or partial: a Suspend can run on a
--                                        report already actioned); evidence a report still owes
--                                        (pending_files, 0019); a brand copy being made from the files.
--   booked_release_reason(row, now)      why a removed booked post's files may go now, or NULL:
--                                        'settled' (0021 and 0023's rules, unchanged),
--                                        'licence_ended' or 'rights_ended' (D7, below).
--   release_booked_files_detail(int)     the release step, with what it did and saw (jsonb): released
--                                        (also by reason), held, waiting (approved files kept for the
--                                        brand) and backlog (due, left for the next run).
--   release_booked_files(int)            the same step, as before: its released count. An older build
--                                        calls this; the build with D7 calls the detail.
--
-- D7's rule. An approved or launched post the creator deleted (never a moderator's removal: the
-- takedown cleans that up), whose withdraw SokoSauti confirmed (notice_sent_at), is released:
--   licence_ended   when the creator is suspended (account_suspensions), when the escrow here says
--                   refunded (a refund after the release reaches only collab_escrow_state;
--                   post_bookings.booking_state moves from 'open' only), or when a moderator removed
--                   the post through a report about it (history names 'removed');
--   rights_ended    when this app holds the payout as paid and booked_rights_end(approval,
--                   payout_paid_at) is past (strictly: SokoSauti expires a file when rights_until <
--                   now()). The approval is post_bookings.reviewed_at (SokoSauti's approved_at, from
--                   the Collabs reconcile); when that never arrived, notice_sent_at, which is always
--                   later: SokoSauti refuses to approve a removed post, and it stamped the removal
--                   before it confirmed the withdraw. No payout, a payout not yet paid or one reversed
--                   (or a booking whose escrow row here is keyed by its campaign code only) releases
--                   nothing. The account's deletion needs no rule: its rows cascade (0021) and 0016
--                   queues its folder.
-- A brand copy that is ready or purged settles the post as 0023 did. A failed copy holds nothing (it
-- holds no files, and the window it could run in is over). Nobody is told anything: no push, no email,
-- no notice. The storage cleanup worker still keeps a file another post uses.
--
-- Needs 0016 (storage_cleanup_queue), 0017 to 0019 (content_reports with history and pending_files,
-- account_suspensions), 0021_booked_posts, 0023_brand_ad_copies and 0008 (receipt_sent_at); not 0020,
-- 0022, 0024 or 0025.
--
-- Deploy order: either. The build with D7 calls release_booked_files_detail and falls back to
-- release_booked_files while 0026 is missing (today's behaviour). An older build's
-- release_booked_files gets 0026's rules once it is applied.
--
-- Apply by hand (never drizzle-kit migrate), as one transaction: psql -v ON_ERROR_STOP=1 -1 -f
-- 0026_booked_rights_release.sql (or the SQL editor). Record it in drizzle.__drizzle_migrations with
-- created_at = 1792417085287 (its "when" in meta/_journal.json) and hash = the sha256 of this file as
-- committed (sha256sum drizzle/migrations/0026_booked_rights_release.sql), only after it printed
-- COMMIT. It takes brief locks on collab_escrow_state (the new column and its trigger); lock_timeout
-- is 3 s, and a timeout changes nothing: run it again. Safe to re-run. scripts/verify-0026/run.sh
-- applies it twice on a local PostgreSQL built from the repo's migrations up to 0019, 0021 and 0023
-- (production's columns) and checks every rule, hold, time boundary and grant.
--
-- Manual verification (as postgres; rolled back):
--   BEGIN;
--   SELECT public.booked_rights_end('2028-02-29 10:00:00+00', '2028-01-05 08:00:00+00');  -- 2029-02-28 10:00:00+00
--   SELECT count(*) FROM pg_trigger WHERE tgname = 'stamp_escrow_payout_paid_at';         -- 1
--   SELECT count(*) FROM public.collab_escrow_state
--    WHERE (payout_status = 'paid') IS DISTINCT FROM (payout_paid_at IS NOT NULL);         -- 0
--   SELECT has_function_privilege('authenticated', 'public.release_booked_files_detail(integer)',
--            'EXECUTE');                                                                   -- f
--   -- What the next runs would release, and why (read only):
--   SELECT b.post_id, public.booked_release_reason(b) AS why,
--          public.booked_files_held(b.post_id, b.creator_id, b.deliverable_id, b.files) AS held
--     FROM public.post_bookings b WHERE b.removed_at IS NOT NULL AND b.files_released_at IS NULL;
--   ROLLBACK;
--
-- Rollback (files already released stay released; their queue rows may have run):
--   re-apply 0023's section 7 (its release_booked_files) first, since 0026's calls the detail; then
--   DROP TRIGGER IF EXISTS stamp_escrow_payout_paid_at ON public.collab_escrow_state;
--   DROP FUNCTION IF EXISTS public.release_booked_files_detail(integer),
--     public.booked_release_reason(public.post_bookings, timestamptz),
--     public.booked_files_held(uuid, uuid, uuid, text[]), public.booked_rights_end(timestamptz, timestamptz),
--     public.stamp_escrow_payout_paid_at();
--   ALTER TABLE public.collab_escrow_state DROP COLUMN IF EXISTS payout_paid_at;
--   NOTIFY pgrst, 'reload schema';

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.post_bookings') IS NULL OR to_regclass('public.brand_ad_copies') IS NULL
     OR to_regclass('public.storage_cleanup_queue') IS NULL OR to_regclass('public.account_suspensions') IS NULL
     OR to_regclass('public.content_reports') IS NULL OR to_regclass('public.collab_escrow_state') IS NULL THEN
    RAISE EXCEPTION '0026 needs 0016, 0017, 0021_booked_posts and 0023_brand_ad_copies: apply them first';
  END IF;
  IF (SELECT count(*) FROM pg_attribute
       WHERE NOT attisdropped
         AND ((attrelid = 'public.content_reports'::regclass AND attname IN ('pending_files', 'history'))
              OR (attrelid = 'public.collab_escrow_state'::regclass
                  AND attname IN ('payout_status', 'receipt_sent_at', 'escrow_status')))) <> 5 THEN
    RAISE EXCEPTION '0026 needs content_reports.pending_files and history (0018, 0019) and collab_escrow_state.payout_status, escrow_status and receipt_sent_at (0008)';
  END IF;
END $$;

-- 1. The payout receipt, as this app hears it (D5). ------------------------------------------------
ALTER TABLE public.collab_escrow_state ADD COLUMN IF NOT EXISTS payout_paid_at timestamptz;
-- The trigger goes while the rows are set, so a re-run's backfill is not turned back by it.
DROP TRIGGER IF EXISTS stamp_escrow_payout_paid_at ON public.collab_escrow_state;
UPDATE public.collab_escrow_state
   SET payout_paid_at = GREATEST(updated_at, receipt_sent_at)
 WHERE payout_status = 'paid' AND payout_paid_at IS NULL;
UPDATE public.collab_escrow_state
   SET payout_paid_at = NULL
 WHERE payout_status IS DISTINCT FROM 'paid' AND payout_paid_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.stamp_escrow_payout_paid_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.payout_status IS DISTINCT FROM 'paid' THEN
    NEW.payout_paid_at := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.payout_status IS DISTINCT FROM 'paid' THEN
    NEW.payout_paid_at := now();
  ELSE
    NEW.payout_paid_at := COALESCE(OLD.payout_paid_at, now());
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.stamp_escrow_payout_paid_at() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.stamp_escrow_payout_paid_at() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER stamp_escrow_payout_paid_at
  BEFORE INSERT OR UPDATE OF payout_status, payout_paid_at ON public.collab_escrow_state
  FOR EACH ROW EXECUTE FUNCTION public.stamp_escrow_payout_paid_at();

-- 2. The window's end. ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booked_rights_end(p_approved_at timestamptz, p_paid_at timestamptz)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN p_approved_at IS NOT NULL AND p_paid_at IS NOT NULL
              THEN (GREATEST(p_approved_at, p_paid_at) AT TIME ZONE 'UTC' + interval '12 months') AT TIME ZONE 'UTC'
         END;
$$;
ALTER FUNCTION public.booked_rights_end(timestamptz, timestamptz) OWNER TO postgres;

-- 3. The holds. -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.booked_files_held(
  p_post uuid,
  p_creator uuid,
  p_deliverable uuid,
  p_files text[]
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
           SELECT 1 FROM public.content_reports r
            WHERE r.status <> 'dismissed'
              AND ((r.reason = 'child_safety' AND r.evidence_paths && COALESCE(p_files, '{}'::text[]))
                   OR r.pending_files && COALESCE(p_files, '{}'::text[])
                   OR (r.status = 'open'
                       AND (r.evidence_paths && COALESCE(p_files, '{}'::text[])
                            OR (r.target_type = 'post' AND r.target_id = p_post)
                            OR r.target_owner_id = p_creator))))
      -- A suspension still at work, or one whose evidence copy isn't known to be whole. The row is
      -- written first and the account's evidence (every file) copied minutes later, under the
      -- report's lease; the report may already be actioned (a Remove or a Report to authorities
      -- before the Suspend), and a chat report's owner need not be the member suspended, so the
      -- row's own report is asked. Held while that report is open or leased, until it records this
      -- member's suspension ('suspended', detail "<user id>: ..."), and while the latest such record
      -- still says to repeat the steps (an account listed only in part, among others).
      OR EXISTS (
           SELECT 1 FROM public.account_suspensions s
             JOIN public.content_reports r ON r.id = s.report_id
            WHERE s.user_id = p_creator
              AND (r.status = 'open'
                   OR r.working_until > now()
                   -- No record yet (NULL) holds, as does a record that says to repeat.
                   OR COALESCE((SELECT h.value ->> 'detail'
                                  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.history) = 'array'
                                                                 THEN r.history ELSE '[]'::jsonb END)
                                       WITH ORDINALITY AS h(value, n)
                                 WHERE h.value ->> 'action' = 'suspended'
                                   AND h.value ->> 'detail' LIKE s.user_id::text || ':%'
                                 ORDER BY h.n DESC
                                 LIMIT 1) LIKE '%repeat the suspension steps%', true)))
      OR EXISTS (
           SELECT 1 FROM public.brand_ad_copies c
            WHERE c.status = 'copying'
              AND (c.source_post_id = p_post
                   OR c.deliverable_id = p_deliverable
                   OR c.source_paths && COALESCE(p_files, '{}'::text[])));
$$;
ALTER FUNCTION public.booked_files_held(uuid, uuid, uuid, text[]) OWNER TO postgres;

-- 4. Why a removed booked post's files may go now (holds aside). ---------------------------------------
CREATE OR REPLACE FUNCTION public.booked_release_reason(b public.post_bookings, p_now timestamptz DEFAULT now())
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    -- Not this step's: still up, already released, a moderator's removal (the takedown's to clean
    -- up), or a withdraw SokoSauti hasn't confirmed yet.
    WHEN b.removed_at IS NULL OR b.files_released_at IS NOT NULL
      OR COALESCE(b.removed_reason, 'unknown') IN ('moderation', 'child_safety')
      OR b.notice_sent_at IS NULL
      THEN NULL
    -- 0021 and 0023, unchanged: never delivered, withdrawn or replaced; refunded or cancelled; paid
    -- 30 days ago and never approved; approved and the brand's copy ready or purged.
    WHEN b.review_status IN ('none', 'withdrawn', 'replaced')
      OR b.booking_state IN ('refunded', 'cancelled')
      OR (b.paid_at < p_now - interval '30 days' AND b.review_status NOT IN ('approved', 'launched'))
      OR (b.review_status IN ('approved', 'launched')
          AND EXISTS (SELECT 1 FROM public.brand_ad_copies c
                       WHERE c.source_post_id = b.post_id AND c.status IN ('ready', 'purged'))
          AND NOT EXISTS (SELECT 1 FROM public.brand_ad_copies c
                           WHERE c.source_post_id = b.post_id AND c.status = 'copying'))
      THEN 'settled'
    WHEN b.review_status NOT IN ('approved', 'launched')
      THEN NULL
    -- D7: the licence ended early.
    WHEN EXISTS (SELECT 1 FROM public.account_suspensions s WHERE s.user_id = b.creator_id)
      OR EXISTS (SELECT 1 FROM public.collab_escrow_state e
                  WHERE e.booking_id = b.booking_id::text AND e.escrow_status = 'refunded')
      OR EXISTS (SELECT 1 FROM public.content_reports r
                  WHERE r.target_type = 'post' AND r.target_id = b.post_id AND r.status = 'actioned'
                    AND (r.action_taken = 'removed' OR r.history @> '[{"action": "removed"}]'::jsonb))
      THEN 'licence_ended'
    -- D7: the rights window is over.
    WHEN public.booked_rights_end(
           COALESCE(b.reviewed_at, b.notice_sent_at),
           (SELECT e.payout_paid_at FROM public.collab_escrow_state e
             WHERE e.booking_id = b.booking_id::text AND e.payout_status = 'paid')) < p_now
      THEN 'rights_ended'
  END;
$$;
ALTER FUNCTION public.booked_release_reason(public.post_bookings, timestamptz) OWNER TO postgres;

-- 5. The release step (AD-SPEC 4.5, step 3, with D7). -----------------------------------------------
CREATE OR REPLACE FUNCTION public.release_booked_files_detail(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  v_settled integer := 0;
  v_licence integer := 0;
  v_rights integer := 0;
  v_held integer := 0;
  v_waiting integer := 0;
  v_backlog integer := 0;
BEGIN
  FOR r IN
    SELECT b.post_id, b.files, public.booked_release_reason(b) AS why
      FROM public.post_bookings b
     WHERE b.removed_at IS NOT NULL AND b.files_released_at IS NULL
       AND public.booked_release_reason(b) IS NOT NULL
       AND NOT public.booked_files_held(b.post_id, b.creator_id, b.deliverable_id, b.files)
     ORDER BY b.removed_at
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 500))
     FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.post_bookings SET files_released_at = now(), updated_at = now() WHERE post_id = r.post_id;
    INSERT INTO public.storage_cleanup_queue (bucket_id, path)
      SELECT 'creator-media', f FROM unnest(r.files) f
    ON CONFLICT (bucket_id, path) DO NOTHING;
    IF r.why = 'licence_ended' THEN
      v_licence := v_licence + 1;
    ELSIF r.why = 'rights_ended' THEN
      v_rights := v_rights + 1;
    ELSE
      v_settled := v_settled + 1;
    END IF;
  END LOOP;

  -- What stays, for the log: due but held, approved files kept for the brand, and due ones left for
  -- the next run (the limit).
  SELECT count(*) FILTER (WHERE s.why IS NOT NULL AND s.held),
         count(*) FILTER (WHERE s.why IS NULL AND s.for_brand),
         count(*) FILTER (WHERE s.why IS NOT NULL AND NOT s.held)
    INTO v_held, v_waiting, v_backlog
    FROM (SELECT public.booked_release_reason(b) AS why,
                 public.booked_files_held(b.post_id, b.creator_id, b.deliverable_id, b.files) AS held,
                 (b.review_status IN ('approved', 'launched') AND b.notice_sent_at IS NOT NULL
                  AND COALESCE(b.removed_reason, 'unknown') NOT IN ('moderation', 'child_safety')) AS for_brand
            FROM public.post_bookings b
           WHERE b.removed_at IS NOT NULL AND b.files_released_at IS NULL) s;

  RETURN jsonb_build_object(
    'released', v_settled + v_licence + v_rights,
    'settled', v_settled,
    'licence_ended', v_licence,
    'rights_ended', v_rights,
    'held', v_held,
    'waiting', v_waiting,
    'backlog', v_backlog);
END;
$$;
ALTER FUNCTION public.release_booked_files_detail(integer) OWNER TO postgres;

CREATE OR REPLACE FUNCTION public.release_booked_files(p_limit integer DEFAULT 50)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (public.release_booked_files_detail(p_limit) ->> 'released')::integer;
$$;
ALTER FUNCTION public.release_booked_files(integer) OWNER TO postgres;

-- 6. Who runs what. ---------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.booked_rights_end(timestamptz, timestamptz),
  public.booked_files_held(uuid, uuid, uuid, text[]),
  public.booked_release_reason(public.post_bookings, timestamptz),
  public.release_booked_files_detail(integer), public.release_booked_files(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booked_rights_end(timestamptz, timestamptz),
  public.booked_files_held(uuid, uuid, uuid, text[]),
  public.booked_release_reason(public.post_bookings, timestamptz),
  public.release_booked_files_detail(integer), public.release_booked_files(integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
