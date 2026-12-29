-- Rollback of drizzle/migrations/0027_security_week1.sql, back to production's state before it
-- (3 Nov 2026, read from the live pg_policies, ACLs and pg_get_functiondef). Run as one transaction:
--   psql -v ON_ERROR_STOP=1 -1 -f scripts/verify-0027/down.sql
-- It reopens C-1, C-2 and C-8, and what the attack review closed in 0027 (the membership and
-- suspension oracles, the realtime publication of the chat tables, a second direct chat per pair,
-- self-verify by INSERT, many live claims per helper): run it only to go back to a build that writes
-- chats with the user's own client, and re-apply 0027 as soon as that build is gone. Rows written while 0027 was in place
-- stay, but for the tables it added (sign_in_attempts, video_normalization_holds), which go. The staging bucket is removed only when it holds no object (else a NOTICE says so; its files
-- go through the Storage API). scripts/verify-0027/run.sh proves down, then 0027 again.

SET LOCAL lock_timeout = '3s';

-- 1. Chats: 0026's policies and Supabase's default table grants.
DROP POLICY IF EXISTS conversations_update_group_member ON public.conversations;
DROP POLICY IF EXISTS conversations_insert_own ON public.conversations;
DROP POLICY IF EXISTS conversations_update_member ON public.conversations;
CREATE POLICY conversations_insert_own ON public.conversations FOR INSERT TO authenticated
  WITH CHECK (created_by = auth.uid());
CREATE POLICY conversations_update_member ON public.conversations FOR UPDATE TO authenticated
  USING (public.is_conversation_member(id, auth.uid()))
  WITH CHECK (public.is_conversation_member(id, auth.uid()));
-- 0027's column grants first, so only the table-level ones stay (as before 0027).
REVOKE UPDATE (title, avatar_url) ON TABLE public.conversations FROM authenticated;
GRANT ALL ON TABLE public.conversations TO anon, authenticated, service_role;

DROP POLICY IF EXISTS participants_insert ON public.conversation_participants;
DROP POLICY IF EXISTS participants_update_own ON public.conversation_participants;
DROP POLICY IF EXISTS participants_delete_own ON public.conversation_participants;
CREATE POLICY participants_insert ON public.conversation_participants FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.created_by = auth.uid())
  );
CREATE POLICY participants_update_own ON public.conversation_participants FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY participants_delete_own ON public.conversation_participants FOR DELETE TO authenticated
  USING (user_id = auth.uid());
REVOKE UPDATE (last_read_at) ON TABLE public.conversation_participants FROM authenticated;
GRANT ALL ON TABLE public.conversation_participants TO anon, authenticated, service_role;

DROP POLICY IF EXISTS messages_insert_member ON public.messages;
CREATE POLICY messages_insert_member ON public.messages FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND public.is_conversation_member(conversation_id, auth.uid()));
GRANT ALL ON TABLE public.messages TO anon, authenticated, service_role;

-- The membership and suspension checks as production had them (they answer about any account); the
-- bodies and settings are byte for byte the live ones (the verify script compares their md5).
CREATE OR REPLACE FUNCTION public.is_conversation_member(_conversation_id uuid, _user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversation_participants
    WHERE conversation_id = _conversation_id AND user_id = _user_id
  )
$$;
CREATE OR REPLACE FUNCTION public.is_suspended(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT _user_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.account_suspensions WHERE user_id = _user_id)
$$;

-- No guard on a second direct chat for a pair.
DROP TRIGGER IF EXISTS conversation_participants_one_direct_per_pair ON public.conversation_participants;
DROP FUNCTION IF EXISTS public.one_direct_chat_per_pair();

-- conversations and conversation_participants back in the realtime publication.
DO $$
DECLARE
  t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['conversations', 'conversation_participants'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

-- 2. request_verification as production had it, and the function grants (authenticated and the
-- service role; never anon or PUBLIC).
CREATE OR REPLACE FUNCTION public.request_verification(_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  cnt int;
  new_status text;
BEGIN
  IF auth.uid() <> _user_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT COUNT(*) INTO cnt FROM public.profiles WHERE verified = true;
  IF cnt < 100 THEN
    UPDATE public.profiles
      SET verified = true, verification_status = 'approved',
          verification_requested_at = now(), verified_at = now()
      WHERE id = _user_id;
    new_status := 'approved';
  ELSE
    UPDATE public.profiles
      SET verification_status = 'pending', verification_requested_at = now()
      WHERE id = _user_id AND verified = false;
    new_status := 'pending';
  END IF;
  RETURN new_status;
END; $function$;
REVOKE ALL ON FUNCTION public.request_verification(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated, service_role;

-- A new profile row is written as sent again (the UPDATE triggers stay as they were).
DROP TRIGGER IF EXISTS profiles_protect_sensitive_insert ON public.profiles;
DROP FUNCTION IF EXISTS public.protect_profile_sensitive_insert();

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.has_role(uuid, public.app_role)',
    'public.approved_verified_count()',
    'public.beta50_slots_remaining()',
    'public.is_handle_available(text)',
    'public.increment_post_views(uuid)',
    'public.increment_post_views(uuid, text)'
  ] LOOP
    IF to_regprocedure(f) IS NOT NULL THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
    END IF;
  END LOOP;
END $$;

-- 3. The normaliser's staging.
DROP POLICY IF EXISTS normalize_staging_insert_claimed ON storage.objects;
DROP POLICY IF EXISTS normalize_staging_read_own ON storage.objects;
DROP FUNCTION IF EXISTS public.normalize_staging_path_ok(text);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'normalize-staging') THEN
    RAISE NOTICE 'normalize-staging still holds files: the bucket stays (empty it through the Storage API, then delete it)';
  ELSE
    DELETE FROM storage.buckets WHERE id = 'normalize-staging';
  END IF;
END $$;
DROP TABLE IF EXISTS public.video_normalization_holds;
DROP TRIGGER IF EXISTS video_normalization_claims_one_per_helper ON public.video_normalization_claims;
DROP FUNCTION IF EXISTS public.one_live_claim_per_helper();
ALTER TABLE public.video_normalization_claims
  DROP CONSTRAINT IF EXISTS video_normalization_claims_source_duration_check;
ALTER TABLE public.video_normalization_claims DROP COLUMN IF EXISTS source_duration_ms;
GRANT ALL ON TABLE public.video_normalization_claims TO anon, authenticated, service_role;

-- 4. The sign-in throttle.
DO $$
BEGIN
  -- Nested: cron.job is parsed only where pg_cron exists.
  IF to_regprocedure('cron.unschedule(text)') IS NOT NULL THEN
    PERFORM cron.unschedule('purge-sign-in-attempts')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-sign-in-attempts');
  END IF;
END $$;
DROP TABLE IF EXISTS public.sign_in_attempts;

NOTIFY pgrst, 'reload schema';
