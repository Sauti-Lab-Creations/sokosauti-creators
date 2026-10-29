-- Account deletion for creators, and removal of a SokoSauti brand copy (owner decisions, 29 Oct 2026,
-- with the revision for chats, Paystack notifications and files).
--
--   creator_deletion_blocker(uuid)     read-only. Money held or owed to the creator: escrow funded
--                                      or release_pending, or a payout awaiting an account,
--                                      processing, needing an OTP, or failed. blocked = true refuses
--                                      the deletion. A paid or reversed payout does not block (owner
--                                      decision, 29 Oct 2026).
--   delete_creator_account_data(uuid)  one transaction. Locks collab_escrow_state against writes
--                                      (SHARE ROW EXCLUSIVE, so no escrow row can be added or changed
--                                      until it commits), re-checks the blocker, and refuses with
--                                      ok = false, changing nothing. Otherwise: strips the creator's
--                                      own Paystack notifications, cuts the account link on the
--                                      payment records, takes the creator out of their chats, clears
--                                      other creators' trailers that point into the creator's folder,
--                                      queues the creator's files, and deletes the creator's rows. The
--                                      app deletes the auth user afterwards, never here.
--   delete_brand_copy(uuid)            the SokoSauti brand copy: the brand leaves its chats the same
--                                      way, its files are queued the same way, and its notifications
--                                      go. Run by the brand.deleted handler before it deletes the
--                                      brand's auth user. It changes no creator's row.
--   detach_account_from_chats(uuid)    helper for the two functions above. Executable by no role.
--   queue_account_storage(uuid)        helper for the two functions above: queues the account's
--                                      files. Executable by no role.
--   paystack_event_keep_payload(jsonb) helper: the part of a Paystack event that is kept. Executable
--                                      by no role.
--   storage_cleanup_token_valid(text)  read-only. Whether a bearer token equals the Vault secret
--                                      storage_cleanup_secret. The storage worker's only auth check.
--
-- Chats (owner decision A): a conversation with other people stays, with their messages. The
-- account's own messages and its participation go. A conversation left with nobody in it goes.
-- conversations.created_by is NOT NULL and cascades from auth.users, so a conversation the account
-- started is handed to another participant first. Without that, deleting the auth user would remove
-- the conversation for the other party.
--
-- Paystack notifications (owner decision B, the rules of SokoSauti's 0028): paystack_events rows
-- change only when they belong to the account's own payments. A row matches by one of the account's
-- payment references (payment_fulfillments, premium_grants, premium_subscriptions.last_payment_reference),
-- by a transaction reference equal to one of them, or by a customer or subscription code that no other
-- account holds. Never by email. A reference another account holds is not the account's. A NULL never
-- matches. A matched row keeps event and reference, and inside data only reference, transaction_reference,
-- status, amount, currency and paid_at. customer_code (the customer block) is set to NULL. The card
-- authorisation, the payer's email, name, phone, IP address and metadata are dropped. subscription_code
-- stays, as it does in SokoSauti.
--
-- Files (owner decision C): every object in a bucket on the list below, under the account's paths, is
-- queued in storage_cleanup_queue: <uid>/... (posts, covers, avatars, stories, normalised video) and
-- avatars/<uid>/... (the other avatar path that mediaValidation accepts). The same goes for a brand
-- copy. So is the video copy a community helper normalised for one of the account's posts: that
-- post's trailer_url, in the helper's folder. Only the shape VideoNormalizerWorker uploads
-- (<helper uid>/<digits>-norm.mp4) on a post marked video_normalized is taken: createPost accepts a
-- path in any folder, so a looser match could queue another account's file. A file that a post of
-- another account still uses (cover_url, media_url, trailer_url or one of its slides) is not queued
-- and stays. Before that, a creator's deletion clears other creators'
-- trailers that point into its folder (a video it normalised for someone else's post): trailer_url
-- goes to NULL and video_normalized to false, so the post is normalised again from its own media_url.
-- The worker at /api/public/storage-cleanup removes the files through the Storage API, which also
-- removes the storage.objects rows. It takes only rows that are due (next_attempt_at), re-checks the
-- same post references before it removes a file, and on a failure keeps the row and pushes it back
-- (10 minutes, doubling per attempt, at most a day). This migration never deletes from
-- storage.objects: the storage schema refuses direct deletes, and the files would stay behind.
-- Bucket list: the CHECK on storage_cleanup_queue, the list in queue_account_storage, and
-- STORAGE_CLEANUP_BUCKETS in src/lib/storage-cleanup.server.ts. The contract test in
-- tests/account/creatorDeletionMigration.test.ts reads all three and fails when they differ. Live
-- (29 Oct 2026, catalog): creator-media is the only bucket, public, and every one of its objects sits
-- under <uid>/ or avatars/<uid>/. A new bucket needs a new migration.
--
-- Kept for 7 years: payment_fulfillments rows, with user_id set to NULL so they no longer point at an
-- account. A paid premium_grants row with no fulfilment row gets one first, so no payment evidence is
-- lost. Nothing purges payment_fulfillments yet: the 7-year purge is a separate job.
-- Kept as opt-outs, never deleted: email_unsubscribe_tokens, suppressed_emails.
-- Posts go with the comments on them, as before.
-- Email send log: the rows for every address the account used (its sign-in address, a pending new
-- address, its billing address and its payout address) are deleted.
-- Other people's notifications about the account stay, with no link to it (actor_id NULL) and without
-- the text copied from it (body NULL: a comment's first 140 characters, or a post caption).
--
-- Schedule (section 7): the worker runs every 10 minutes. Where pg_cron, pg_net and supabase_vault
-- are installed (Supabase), the worker's bearer token is the Vault secret storage_cleanup_secret. This
-- file creates it with a random value when it does not exist yet (a re-apply keeps it), so no person
-- handles the token and the app's environment holds no copy: the job reads it from Vault when it runs,
-- and the worker checks it with storage_cleanup_token_valid (service_role only). cron.job holds no
-- secret. A database without those extensions (a local copy) gets no secret and no job, only a NOTICE,
-- and its worker answers 401. Check cron.job after the apply.
--
-- Every function is SECURITY DEFINER with an explicit search_path, except paystack_event_keep_payload.
-- The three entry points and the worker's token check are executable by service_role only. Safe to re-run, also over an earlier revision of this file
-- (CREATE OR REPLACE, IF NOT EXISTS, the queue's next_attempt_at is added if missing, the CHECK is
-- dropped and re-added, the job is unscheduled before it is scheduled).
-- Applied by hand, never drizzle-kit migrate, as one transaction (psql -v ON_ERROR_STOP=1 -1, or the SQL
-- editor). It only adds a table, functions, a Vault secret and a job, and changes nothing the build
-- before it uses, so apply it before publishing the build that calls these functions: that build's
-- account deletion then works from its first request. Until that build is live the job's calls to
-- /api/public/storage-cleanup fail harmlessly and the queued rows wait.
-- Applying it takes no lock on any account table: the new table is created empty. When called,
-- delete_creator_account_data holds its escrow lock until it commits, so escrow writes for every
-- creator (the directory webhooks) wait for that long; reads do not.
-- Record it in drizzle.__drizzle_migrations only after it printed COMMIT, with
-- created_at = 1792417075287 (its "when" in meta/_journal.json, so drizzle-kit migrate counts it as
-- applied) and hash = the sha256 of this file as committed. Compute the hash from the file, never
-- from a copy pasted here: sha256sum drizzle/migrations/0016_creator_account_deletion.sql
--
-- Preflight (read-only, as postgres, 29 Oct 2026: all expected values were seen on the live catalog):
--   SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND p.proname IN ('creator_deletion_blocker', 'delete_creator_account_data', 'delete_brand_copy',
--                        'detach_account_from_chats', 'queue_account_storage',
--                        'paystack_event_keep_payload', 'storage_cleanup_token_valid');
--   -- expect no rows
--   SELECT to_regclass('public.storage_cleanup_queue');   -- expect NULL
--   SELECT extname FROM pg_extension WHERE extname IN ('pg_cron', 'pg_net', 'supabase_vault');
--   -- expect all three
--   SELECT count(*) FROM vault.secrets WHERE name = 'storage_cleanup_secret';
--   -- expect 0 (the apply creates it; an existing one is kept)
--   SELECT id, name, public FROM storage.buckets;          -- expect creator-media only
--   SELECT count(*) FROM public.paystack_events;           -- 0 on 29 Oct 2026; the rule applies to later rows
--
-- Manual verification (as postgres, in a transaction that is rolled back). Run it as one script,
-- never statement by statement in an open psql session on the live database:
-- delete_creator_account_data holds its escrow lock until ROLLBACK, and every escrow write for every
-- creator (the directory webhooks, the payout receipts) waits for as long as the session stays open.
-- Save the lines from BEGIN to ROLLBACK as verify.sql and run psql -v ON_ERROR_STOP=1 -f verify.sql
-- (an error ends the session, which rolls back), or run it on a branch or copy of the database.
--   BEGIN;
--   SET LOCAL lock_timeout = '5s';
--   SELECT public.creator_deletion_blocker('<creator uuid>');
--   -- expect {"blocked": false, "escrow_funded": 0, "escrow_release_pending": 0, "payouts_pending": 0}
--   CREATE TEMP TABLE about_creator ON COMMIT DROP AS
--     SELECT id FROM public.notifications WHERE actor_id = '<creator uuid>';
--   SELECT public.delete_creator_account_data('<creator uuid>');
--   -- expect {"ok": true, "deleted": {...}}; then, all 0 rows:
--   SELECT count(*) FROM public.profiles WHERE id = '<creator uuid>';
--   SELECT count(*) FROM public.premium_subscriptions WHERE user_id = '<creator uuid>';
--   SELECT count(*) FROM public.payment_fulfillments WHERE user_id = '<creator uuid>';
--   SELECT count(*) FROM public.conversation_participants WHERE user_id = '<creator uuid>';
--   SELECT count(*) FROM public.messages WHERE sender_id = '<creator uuid>';
--   SELECT count(*) FROM public.conversations WHERE created_by = '<creator uuid>';
--   SELECT count(*) FROM public.notifications n JOIN about_creator a USING (id)
--    WHERE n.actor_id IS NOT NULL OR n.body IS NOT NULL;
--   ROLLBACK;
--   -- Refusal: with a collab_escrow_state row set to escrow_status = 'funded' for the creator,
--   -- delete_creator_account_data returns {"ok": false, "reason": "blocked", ...} and deletes nothing.
--   -- Privileges (expect none for anon, authenticated, PUBLIC; service_role only):
--   SELECT routine_name, grantee FROM information_schema.routine_privileges
--    WHERE routine_schema = 'public'
--      AND routine_name IN ('creator_deletion_blocker', 'delete_creator_account_data', 'delete_brand_copy',
--                           'detach_account_from_chats', 'queue_account_storage',
--                           'paystack_event_keep_payload', 'storage_cleanup_token_valid');
--   SELECT grantee, privilege_type FROM information_schema.role_table_grants
--    WHERE table_schema = 'public' AND table_name = 'storage_cleanup_queue';   -- service_role only
--   -- The worker's schedule (expect one row, '*/10 * * * *', active) and its token:
--   SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'storage-cleanup';
--   SELECT count(*) FROM vault.secrets WHERE name = 'storage_cleanup_secret';      -- expect 1
--   SELECT public.storage_cleanup_token_valid('not-the-token');                     -- expect false
--   SELECT public.storage_cleanup_token_valid(
--     (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'storage_cleanup_secret'));
--   -- expect true (as postgres; never print the secret itself)

SET LOCAL lock_timeout = '5s';

-- 0. The storage cleanup queue. Its CHECK is the bucket list (see the header). The worker takes only
--    rows whose next_attempt_at has come, so a file that keeps failing waits its turn and never holds
--    up the rows behind it.
CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL,
  path text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storage_cleanup_queue_bucket_path_key UNIQUE (bucket_id, path)
);
-- A database that ran an earlier revision of this file has the table without next_attempt_at (the
-- CREATE above then skips); on any other this only prints a NOTICE.
ALTER TABLE public.storage_cleanup_queue
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS storage_cleanup_queue_next_attempt_at_idx
  ON public.storage_cleanup_queue (next_attempt_at);
ALTER TABLE public.storage_cleanup_queue
  DROP CONSTRAINT IF EXISTS storage_cleanup_queue_bucket_id_check,
  ADD CONSTRAINT storage_cleanup_queue_bucket_id_check CHECK (bucket_id IN ('creator-media'));
ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.storage_cleanup_queue TO service_role;

-- 1. Helper: the part of a Paystack event that is kept. An allow-list.
CREATE OR REPLACE FUNCTION public.paystack_event_keep_payload(_payload jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'event', _payload -> 'event',
    'data', jsonb_strip_nulls(jsonb_build_object(
      'reference', _payload #> '{data,reference}',
      'transaction_reference', _payload #> '{data,transaction_reference}',
      'status', _payload #> '{data,status}',
      'amount', _payload #> '{data,amount}',
      'currency', _payload #> '{data,currency}',
      'paid_at', _payload #> '{data,paid_at}'
    ))
  ));
$$;
ALTER FUNCTION public.paystack_event_keep_payload(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.paystack_event_keep_payload(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- 2. Helper: the account's side of its chats. Shared by both deletion functions.
CREATE OR REPLACE FUNCTION public.detach_account_from_chats(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_n bigint;
  v_conversations uuid[];
  v_counts jsonb := '{}'::jsonb;
BEGIN
  -- Every conversation the account is in or started, before its participation goes.
  SELECT array_agg(DISTINCT c.id)
    INTO v_conversations
    FROM public.conversations c
   WHERE c.created_by = _user_id
      OR c.id IN (SELECT p.conversation_id FROM public.conversation_participants p WHERE p.user_id = _user_id);

  -- A conversation the account started, with others in it, passes to one of them (the earliest to
  -- join, then the lowest id, so the choice is stable).
  UPDATE public.conversations c
     SET created_by = (
           SELECT p.user_id
             FROM public.conversation_participants p
            WHERE p.conversation_id = c.id AND p.user_id <> _user_id
            ORDER BY p.joined_at, p.user_id
            LIMIT 1)
   WHERE c.created_by = _user_id
     AND EXISTS (SELECT 1 FROM public.conversation_participants p
                  WHERE p.conversation_id = c.id AND p.user_id <> _user_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversations_handed_over', v_n);

  -- The account's own messages, and its participation. Other people's messages stay.
  DELETE FROM public.messages WHERE sender_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('messages', v_n);

  DELETE FROM public.conversation_participants WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversation_participants', v_n);

  -- Only the conversations of this account that are left with nobody in them.
  DELETE FROM public.conversations c
   WHERE c.id = ANY (COALESCE(v_conversations, ARRAY[]::uuid[]))
     AND NOT EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id = c.id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversations', v_n);

  RETURN v_counts;
END;
$$;
ALTER FUNCTION public.detach_account_from_chats(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.detach_account_from_chats(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 3. Helper: the account's files, queued for the worker. Shared by both deletion functions. Every
--    object under the account's two path shapes in each bucket on the list, and the video copy a
--    community helper normalised for one of the account's posts (its trailer_url, in the helper's
--    folder, in the shape VideoNormalizerWorker uploads: <helper uid>/<digits>-norm.mp4), except one
--    that a post of another account still uses (cover_url, media_url, trailer_url or one of its
--    slides): that file stays. Called before the account's posts are deleted. The worker removes the
--    rest through the Storage API; storage.objects is not touched here.
CREATE OR REPLACE FUNCTION public.queue_account_storage(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_n bigint;
BEGIN
  INSERT INTO public.storage_cleanup_queue (bucket_id, path)
  SELECT o.bucket_id, o.name
    FROM storage.objects o
   WHERE o.bucket_id IN ('creator-media')
     AND (starts_with(o.name, _user_id::text || '/')
          OR starts_with(o.name, 'avatars/' || _user_id::text || '/')
          OR o.name IN (SELECT t.trailer_url
                          FROM public.posts t
                         WHERE t.creator_id = _user_id
                           AND t.video_normalized
                           AND t.trailer_url ~ '^[0-9a-f-]{36}/[0-9]+-norm\.mp4$'))
     AND NOT EXISTS (
           SELECT 1
             FROM public.posts p
            CROSS JOIN LATERAL unnest(ARRAY[p.cover_url, p.media_url, p.trailer_url] || p.slides) AS u(path)
            WHERE p.creator_id <> _user_id
              AND u.path = o.name)
  ON CONFLICT (bucket_id, path) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('storage_objects_queued', v_n);
END;
$$;
ALTER FUNCTION public.queue_account_storage(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.queue_account_storage(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 4. The blocker: read-only, so it can run on any path. The blocking payout statuses are the ones
--    directory-collab.server.ts accepts that leave money still on its way to the creator:
--    awaiting_payout_account, processing, otp_required, failed. 'paid' and 'reversed' do not block
--    (owner decision, 29 Oct 2026).
CREATE OR REPLACE FUNCTION public.creator_deletion_blocker(_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
  SELECT jsonb_build_object(
    'blocked',
      count(*) FILTER (
        WHERE e.escrow_status IN ('funded', 'release_pending')
           OR e.payout_status IN ('awaiting_payout_account', 'processing', 'otp_required', 'failed')
      ) > 0,
    'escrow_funded', count(*) FILTER (WHERE e.escrow_status = 'funded'),
    'escrow_release_pending', count(*) FILTER (WHERE e.escrow_status = 'release_pending'),
    'payouts_pending', count(*) FILTER (
      WHERE e.payout_status IN ('awaiting_payout_account', 'processing', 'otp_required', 'failed')
    )
  )
  FROM public.collab_escrow_state e
  WHERE e.creator_id = _user_id
     OR e.raw ->> 'influencer_id' = _user_id::text;
$$;
ALTER FUNCTION public.creator_deletion_blocker(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.creator_deletion_blocker(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.creator_deletion_blocker(uuid) TO service_role;

-- 5. The creator's data, in one transaction.
CREATE OR REPLACE FUNCTION public.delete_creator_account_data(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_blocker jsonb;
  v_emails text[];
  v_refs text[];
  v_customer_codes text[];
  v_subscription_codes text[];
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'delete_creator_account_data: a user id is required';
  END IF;

  -- Lock the escrow mirror against writes before the blocker reads it, so a funding push cannot
  -- land between the check and the delete below: an INSERT or UPDATE of any escrow row waits until
  -- this transaction ends. Reads go on. Locking the existing rows would not do: a new row could
  -- still be inserted.
  LOCK TABLE public.collab_escrow_state IN SHARE ROW EXCLUSIVE MODE;

  v_blocker := public.creator_deletion_blocker(_user_id);
  IF (v_blocker ->> 'blocked')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'blocked', 'blocker', v_blocker);
  END IF;

  -- Payment records. A paid grant with no fulfilment row gets one, without an account.
  INSERT INTO public.payment_fulfillments
    (reference, provider, user_id, purpose, source, event, amount_minor, currency, details, created_at)
  SELECT g.paystack_reference, 'paystack', NULL, 'legacy_premium_grant', 'account_deletion', NULL,
         g.amount_cents, g.currency,
         jsonb_build_object('grant_type', g.grant_type, 'granted_at', g.granted_at),
         COALESCE(g.granted_at, now())
    FROM public.premium_grants g
   WHERE g.creator_id = _user_id
     AND g.grant_type = 'paid'
     AND g.paystack_reference IS NOT NULL
  ON CONFLICT (reference) DO NOTHING;

  -- Paystack notifications: the account's own references and codes, each one held by no other
  -- account. Taken before the account links go.
  SELECT array_agg(DISTINCT x.r)
    INTO v_refs
    FROM (
      SELECT pf.reference AS r FROM public.payment_fulfillments pf WHERE pf.user_id = _user_id
      UNION
      SELECT g.paystack_reference FROM public.premium_grants g WHERE g.creator_id = _user_id
      UNION
      SELECT s.last_payment_reference FROM public.premium_subscriptions s WHERE s.user_id = _user_id
    ) x
   WHERE x.r IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.payment_fulfillments o
                      WHERE o.reference = x.r AND o.user_id IS NOT NULL AND o.user_id <> _user_id)
     AND NOT EXISTS (SELECT 1 FROM public.premium_grants o
                      WHERE o.paystack_reference = x.r AND o.creator_id <> _user_id)
     AND NOT EXISTS (SELECT 1 FROM public.premium_subscriptions o
                      WHERE o.last_payment_reference = x.r AND o.user_id <> _user_id);

  SELECT array_agg(DISTINCT s.paystack_customer_code)
    INTO v_customer_codes
    FROM public.premium_subscriptions s
   WHERE s.user_id = _user_id
     AND s.paystack_customer_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.premium_subscriptions o
                      WHERE o.paystack_customer_code = s.paystack_customer_code
                        AND o.user_id <> _user_id);

  SELECT array_agg(DISTINCT s.paystack_subscription_code)
    INTO v_subscription_codes
    FROM public.premium_subscriptions s
   WHERE s.user_id = _user_id
     AND s.paystack_subscription_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.premium_subscriptions o
                      WHERE o.paystack_subscription_code = s.paystack_subscription_code
                        AND o.user_id <> _user_id);

  UPDATE public.paystack_events e
     SET payload = public.paystack_event_keep_payload(e.payload),
         customer_code = NULL
   WHERE (e.reference IS NOT NULL AND e.reference = ANY (COALESCE(v_refs, ARRAY[]::text[])))
      OR (e.payload #>> '{data,transaction_reference}' IS NOT NULL
          AND e.payload #>> '{data,transaction_reference}' = ANY (COALESCE(v_refs, ARRAY[]::text[])))
      OR (e.customer_code IS NOT NULL AND e.customer_code = ANY (COALESCE(v_customer_codes, ARRAY[]::text[])))
      OR (e.subscription_code IS NOT NULL AND e.subscription_code = ANY (COALESCE(v_subscription_codes, ARRAY[]::text[])));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('paystack_events_stripped', v_n);

  UPDATE public.payment_fulfillments SET user_id = NULL WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('payment_fulfillments_unlinked', v_n);

  -- The addresses this account used, for the email log below. Taken before the rows go.
  SELECT array_agg(DISTINCT lower(s.addr))
    INTO v_emails
    FROM (
      SELECT u.email::text AS addr FROM auth.users u WHERE u.id = _user_id
      UNION ALL
      SELECT u.email_change::text FROM auth.users u WHERE u.id = _user_id
      UNION ALL
      SELECT p.billing_email FROM public.profiles p WHERE p.id = _user_id
      UNION ALL
      SELECT y.email FROM public.payout_email_sync y WHERE y.creator_id = _user_id
    ) s
   WHERE NULLIF(s.addr, '') IS NOT NULL;

  -- Chats: the creator's own messages and participation; conversations with others stay.
  v_counts := v_counts || public.detach_account_from_chats(_user_id);

  -- Other creators' trailers in this creator's folder (a video it normalised for their post) are
  -- cleared, and the post is marked for normalising again from its own media_url. Then the files,
  -- with the copies other creators normalised for this creator's posts, while those posts still
  -- point at them (the posts go below).
  UPDATE public.posts p
     SET trailer_url = NULL, video_normalized = false
   WHERE p.creator_id <> _user_id
     AND starts_with(p.trailer_url, _user_id::text || '/');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('trailers_cleared', v_n);

  v_counts := v_counts || public.queue_account_storage(_user_id);

  -- Engagement and content.
  DELETE FROM public.comment_likes WHERE user_id = _user_id;
  DELETE FROM public.comments WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('comments', v_n);

  DELETE FROM public.likes WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('likes', v_n);

  DELETE FROM public.saves WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('saves', v_n);

  DELETE FROM public.post_views WHERE viewer_id = _user_id;
  DELETE FROM public.story_views WHERE viewer_id = _user_id;
  DELETE FROM public.stories WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('stories', v_n);

  DELETE FROM public.posts WHERE creator_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('posts', v_n);

  DELETE FROM public.follows WHERE follower_id = _user_id OR following_id = _user_id;
  DELETE FROM public.subscriptions WHERE creator_id = _user_id OR subscriber_id = _user_id;
  DELETE FROM public.notifications WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('notifications', v_n);
  -- Other people's notifications about this account stay, with no link to it and without the text
  -- copied from it (a comment's first 140 characters, a post caption).
  UPDATE public.notifications SET actor_id = NULL, body = NULL WHERE actor_id = _user_id;

  DELETE FROM public.video_normalization_claims WHERE claimed_by = _user_id;

  -- Premium: lifecycle rows and saved card authorisations go; paid grants were kept above.
  DELETE FROM public.premium_subscription_secrets WHERE user_id = _user_id;
  DELETE FROM public.premium_subscriptions WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('premium_subscriptions', v_n);

  DELETE FROM public.premium_grants WHERE creator_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('premium_grants', v_n);

  DELETE FROM public.promo_redemptions WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('promo_redemptions', v_n);

  -- Collab mirror: the blocker proved, under the table lock taken at the start, that no row is
  -- funded, release-pending or paying out.
  DELETE FROM public.collab_escrow_state e
   WHERE e.creator_id = _user_id
      OR e.raw ->> 'influencer_id' = _user_id::text;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('collab_escrow_state', v_n);

  DELETE FROM public.booking_invite_emails WHERE creator_id = _user_id;
  DELETE FROM public.directory_sync_log WHERE creator_id = _user_id;
  DELETE FROM public.payout_email_sync WHERE creator_id = _user_id;

  -- Email send log rows for the account's addresses. Opt-outs stay.
  DELETE FROM public.email_send_log
   WHERE lower(recipient_email) = ANY (COALESCE(v_emails, ARRAY[]::text[]));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('email_send_log', v_n);

  -- Roles, the creator's own brand copy, and the profile itself.
  DELETE FROM public.user_roles WHERE user_id = _user_id;
  DELETE FROM public.brand_identities WHERE user_id = _user_id;
  DELETE FROM public.profiles WHERE id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('profiles', v_n);

  RETURN jsonb_build_object('ok', true, 'deleted', v_counts);
END;
$$;
ALTER FUNCTION public.delete_creator_account_data(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_creator_account_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_creator_account_data(uuid) TO service_role;

-- 6. The SokoSauti brand copy: the brand's messages and participation (the same chat rule), its files
--    (the same queue helper), and its notifications. No creator's row changes: a file that a
--    creator's post uses stays. brand_identities and the brand's auth user are removed afterwards by
--    the app; the FK cascade removes the brand row with the auth user.
CREATE OR REPLACE FUNCTION public.delete_brand_copy(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET row_security = off
AS $$
DECLARE
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'delete_brand_copy: a user id is required';
  END IF;

  -- Only a brand copy may be cleared, never a creator account.
  IF NOT EXISTS (SELECT 1 FROM public.brand_identities b WHERE b.user_id = _user_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_a_brand_copy');
  END IF;

  v_counts := v_counts || public.detach_account_from_chats(_user_id);

  -- The brand's files: its stories, avatar and any post media under its own folder.
  v_counts := v_counts || public.queue_account_storage(_user_id);

  DELETE FROM public.notifications WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('notifications', v_n);
  UPDATE public.notifications SET actor_id = NULL, body = NULL WHERE actor_id = _user_id;

  -- The brand row goes here only if its auth user is already gone (the FK cascade normally removes
  -- it with the auth user, after this call).
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = _user_id) THEN
    DELETE FROM public.brand_identities WHERE user_id = _user_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('brand_identities', v_n);
  END IF;

  RETURN jsonb_build_object('ok', true, 'deleted', v_counts);
END;
$$;
ALTER FUNCTION public.delete_brand_copy(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.delete_brand_copy(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_brand_copy(uuid) TO service_role;

-- 7. The worker's token and schedule.
--    storage_cleanup_token_valid: the worker's auth check. Both sides are compared as SHA-256 digests,
--    so the comparison time says nothing about the secret. Without Vault or without the secret every
--    token is refused.
CREATE OR REPLACE FUNCTION public.storage_cleanup_token_valid(_token text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_secret text;
BEGIN
  IF _token IS NULL OR length(_token) = 0 OR length(_token) > 512 THEN
    RETURN false;
  END IF;
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN false;
  END IF;
  EXECUTE $q$SELECT decrypted_secret FROM vault.decrypted_secrets
             WHERE name = 'storage_cleanup_secret' LIMIT 1$q$
    INTO v_secret;
  IF v_secret IS NULL OR length(v_secret) = 0 THEN
    RETURN false;
  END IF;
  RETURN sha256(convert_to(_token, 'UTF8')) = sha256(convert_to(v_secret, 'UTF8'));
END;
$$;
ALTER FUNCTION public.storage_cleanup_token_valid(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.storage_cleanup_token_valid(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.storage_cleanup_token_valid(text) TO service_role;

--    The schedule, where pg_cron, pg_net and supabase_vault are installed. The Vault secret is created
--    here with a random value (two strong-random UUIDs, 244 random bits, as 64 hex characters) when it
--    does not exist yet; an existing one is kept. The command reads the token from Vault when it runs.
DO $$
DECLARE
  v_has_secret boolean;
BEGIN
  IF NOT (
       EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
   AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net')
   AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'supabase_vault')
  ) THEN
    RAISE NOTICE 'storage-cleanup: not scheduled (pg_cron, pg_net and supabase_vault are needed)';
    RETURN;
  END IF;

  EXECUTE $q$SELECT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'storage_cleanup_secret')$q$
    INTO v_has_secret;
  IF NOT v_has_secret THEN
    EXECUTE $q$SELECT vault.create_secret($1, 'storage_cleanup_secret',
                 'Bearer token of /api/public/storage-cleanup. Created by migration 0016; the cron job and storage_cleanup_token_valid read it.')$q$
      USING replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  END IF;

  PERFORM cron.unschedule('storage-cleanup')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'storage-cleanup');
  PERFORM cron.schedule(
    'storage-cleanup',
    '*/10 * * * *',
    $cron$ SELECT net.http_post(
         url := 'https://creators.sokosauti.com/api/public/storage-cleanup',
         headers := jsonb_build_object(
           'Content-Type', 'application/json',
           'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets
                                           WHERE name = 'storage_cleanup_secret' LIMIT 1)),
         body := '{}'::jsonb
       ); $cron$
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
