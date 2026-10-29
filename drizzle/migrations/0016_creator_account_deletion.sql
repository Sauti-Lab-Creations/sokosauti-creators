-- Account deletion for creators and SokoSauti brand copies (owner decisions, 29 Oct 2026).
--
--   creator_deletion_blocker(uuid)   read-only. Money held or owed to the creator:
--                                    escrow funded or release_pending, or a payout still
--                                    awaiting an account, processing, needing an OTP, or
--                                    failed. blocked = true refuses the deletion.
--   delete_creator_account_data(uuid) one transaction. Re-checks the blocker (under a row
--                                    lock on the creator's escrow rows) and refuses with
--                                    ok = false, changing nothing. Otherwise deletes the
--                                    creator's rows, the creator's own brand copy and the
--                                    creator's chats, and cuts the account link on
--                                    payment_fulfillments. The auth user is deleted by the
--                                    app afterwards (deleteUser), never here.
--   delete_brand_copy(uuid)          the SokoSauti brand copy: the brand's chats and
--                                    notifications. Run by the brand.deleted handler before
--                                    it deletes the brand's auth user. brand_identities goes
--                                    with that auth user (FK ON DELETE CASCADE), so a retry
--                                    can still find the brand while the auth user exists.
--
-- Kept for 7 years: payment_fulfillments rows, with user_id set to NULL so they no longer
-- point at an account. A paid premium_grants row with no fulfillment row gets one first,
-- so no payment evidence is lost. Nothing purges payment_fulfillments yet: the 7-year
-- purge is a separate job.
-- Kept as opt-outs (never deleted): email_unsubscribe_tokens, suppressed_emails.
-- Left alone, no user id: paystack_events, Paystack's own event log keyed by Paystack
-- codes. It can hold a customer's email inside its payload; deciding whether it is a
-- payment record to keep, or to purge with the account, is open.
--
-- Every function is SECURITY DEFINER with an explicit search_path, executable by
-- service_role only. Safe to re-run (CREATE OR REPLACE, no DDL on tables).
-- Applied by hand, never drizzle-kit migrate, as one transaction (psql -1, or the SQL
-- editor). Apply it only after the build that calls these functions is published.
-- Record it in drizzle.__drizzle_migrations (hash = sha256 of this file).
--
-- Preflight (read-only, as postgres): no function of these names exists yet.
--   SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public'
--      AND p.proname IN ('creator_deletion_blocker', 'delete_creator_account_data', 'delete_brand_copy');
--   -- expect no rows
--
-- Manual verification (as postgres, in a transaction that is rolled back):
--   BEGIN;
--   SELECT public.creator_deletion_blocker('<creator uuid>');
--   -- expect {"blocked": false, "escrow_funded": 0, "escrow_release_pending": 0, "payouts_pending": 0}
--   SELECT public.delete_creator_account_data('<creator uuid>');
--   -- expect {"ok": true, "deleted": {...}}; then, all 0 rows:
--   SELECT count(*) FROM public.profiles WHERE id = '<creator uuid>';
--   SELECT count(*) FROM public.premium_subscriptions WHERE user_id = '<creator uuid>';
--   SELECT count(*) FROM public.payment_fulfillments WHERE user_id = '<creator uuid>';  -- expect 0
--   ROLLBACK;
--   -- Refusal: with a collab_escrow_state row set to escrow_status = 'funded' for the creator,
--   -- delete_creator_account_data returns {"ok": false, "reason": "blocked", ...} and deletes nothing.
--   -- Privileges (expect none for anon, authenticated, PUBLIC; service_role only):
--   SELECT routine_name, grantee FROM information_schema.routine_privileges
--    WHERE routine_schema = 'public'
--      AND routine_name IN ('creator_deletion_blocker', 'delete_creator_account_data', 'delete_brand_copy');

SET LOCAL lock_timeout = '5s';

-- 1. The blocker: read-only, so it can run on any path.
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

-- 2. The creator's data, in one transaction.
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
  v_n bigint;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  IF _user_id IS NULL THEN
    RAISE EXCEPTION 'delete_creator_account_data: a user id is required';
  END IF;

  -- Lock the escrow rows the blocker reads, so a funding push cannot land between the
  -- check and the delete.
  PERFORM 1
    FROM public.collab_escrow_state e
   WHERE e.creator_id = _user_id
      OR e.raw ->> 'influencer_id' = _user_id::text
     FOR UPDATE;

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

  UPDATE public.payment_fulfillments SET user_id = NULL WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('payment_fulfillments_unlinked', v_n);

  -- The addresses this account used, for the email log below. Taken before the rows go.
  SELECT array_agg(DISTINCT lower(s.addr))
    INTO v_emails
    FROM (
      SELECT u.email::text AS addr FROM auth.users u WHERE u.id = _user_id
      UNION ALL
      SELECT p.billing_email FROM public.profiles p WHERE p.id = _user_id
      UNION ALL
      SELECT y.email FROM public.payout_email_sync y WHERE y.creator_id = _user_id
    ) s
   WHERE s.addr IS NOT NULL;

  -- Chats: the conversations the creator is in (or started), their messages and participation.
  DELETE FROM public.conversations c
   WHERE c.created_by = _user_id
      OR c.id IN (SELECT p.conversation_id FROM public.conversation_participants p WHERE p.user_id = _user_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversations', v_n);

  DELETE FROM public.messages WHERE sender_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('messages', v_n);

  DELETE FROM public.conversation_participants WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversation_participants', v_n);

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
  -- Other people's notifications about this account stay, with no link to it.
  UPDATE public.notifications SET actor_id = NULL WHERE actor_id = _user_id;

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

  -- Collab mirror: the blocker proved no row is funded, release-pending or paying out.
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

-- 3. The SokoSauti brand copy: its chats and notifications. brand_identities and the
--    brand's auth user are removed afterwards by the app (the FK cascade does the rows).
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

  DELETE FROM public.conversations c
   WHERE c.created_by = _user_id
      OR c.id IN (SELECT p.conversation_id FROM public.conversation_participants p WHERE p.user_id = _user_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('conversations', v_n);

  DELETE FROM public.messages WHERE sender_id = _user_id;
  DELETE FROM public.conversation_participants WHERE user_id = _user_id;

  DELETE FROM public.notifications WHERE user_id = _user_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('notifications', v_n);
  UPDATE public.notifications SET actor_id = NULL WHERE actor_id = _user_id;

  -- The brand row goes here only if its auth user is already gone (the FK cascade
  -- normally removes it with the auth user, after this call).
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

NOTIFY pgrst, 'reload schema';
