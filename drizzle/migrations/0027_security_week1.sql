-- 0027: security week 1 (audit of 3 Nov 2026: C-1, C-2, C-8, CR-S3, CR-S1).
--
-- 1. Chats (C-1 HIGH, C-2 MEDIUM). Any signed-in user could add their own conversation_participants
--    row to any conversation whose id they had (participants_insert let user_id = auth.uid() through),
--    then read every message, post, rename the chat and receive its realtime messages; and anyone
--    could create a conversation or group with any accounts straight through PostgREST
--    (conversations_insert_own), skipping startDirectConversation's rule (a brand, or someone you
--    follow) and sendMessage's moderateText/sanitizeText. Now:
--      conversations              SELECT for members (and the creator), as before. INSERT and DELETE:
--                                 nobody but the service role. UPDATE: only title and avatar_url, only
--                                 of a group chat, only by its members (nothing in the app renames a
--                                 chat or makes a group today, owner Q19). last_message_at is written
--                                 by the server with the service role (sendMessage, the SokoSauti relay).
--      conversation_participants  SELECT for members, as before. INSERT and DELETE: nobody but the
--                                 service role (the app has no Leave; a later one goes through a
--                                 server function). UPDATE: only last_read_at, only of your own row
--                                 (markConversationRead).
--      messages                   SELECT for members, as before. INSERT: nobody but the service role.
--                                 sendMessage checks membership, moderates and sanitises, then inserts
--                                 with the service role; the SokoSauti relay already did. So a member
--                                 can no longer skip the filter or the length cap, backdate a message,
--                                 or take a SokoSauti message's external_id (the relay's idempotency
--                                 key) through PostgREST.
--    Every other table privilege anon and authenticated held on the three tables (Supabase's default
--    ALL, TRUNCATE included) is revoked. Realtime's postgres_changes applies the subscriber's SELECT
--    policy to each change, so a non-member, who can no longer become a member, gets nothing.
--
-- 2. C-8 LOW. request_verification(uuid) was SECURITY DEFINER and set profiles.verified for its
--    caller (as postgres, so protect_profile_sensitive_fields never ran); nothing in the app calls it:
--    dropped. has_role (which accounts are staff) and the other SECURITY DEFINER helpers no screen
--    calls (approved_verified_count, beta50_slots_remaining, is_handle_available,
--    increment_post_views x2) lose EXECUTE for PUBLIC, anon and authenticated; the service role keeps
--    it (foundingVerifiedCount and beta50AuditLog call them with it). Kept for authenticated because
--    a row-level policy calls them as the signed-in user: is_conversation_member (chat policies),
--    has_follow_link (stories_select_connected), is_suspended and is_booked_media (storage.objects'
--    restrictive policies), and settle_my_premium (/billing calls it with the user's client).
--
-- 3. CR-S3 MEDIUM, the community video normaliser. A Premium helper's re-encode of another creator's
--    video went into the helper's own folder and the post was pointed at it, so the helper kept
--    write access to the file the post played. Now the helper may upload only to the private bucket
--    normalize-staging, at <helper>/<post>/<claim token>.mp4, only while holding that claim
--    (normalize_staging_path_ok), and only once (no UPDATE or DELETE policy). The server
--    (submitCommunityNormalizedMedia, service role) copies it into the post owner's own folder,
--    checks the copy (MP4, size, length within tolerance of the claim's source_duration_ms), points
--    the post at the copy and removes the staged file. Nobody but the uploader can read a staged
--    file, and no post can play one (posts name creator-media paths only). video_normalization_claims
--    gets source_duration_ms (the original's length, read when the claim is made).
--    video_normalization_holds (review R1, service role only): posts the community queue leaves alone
--    for a while, so a refused re-encode isn't offered again on the next poll (an hour, a day, then 30
--    days; refusals counts them) and the oldest videos it can't take (a length it can't read, a booked
--    post) can't block the newer ones. Its rows go with their post.
--
-- 4. CR-S1 MEDIUM. sign_in_attempts: the @handle and email sign-in (unifiedSignIn) records each
--    attempt by a keyed hash of the identifier and of the visitor's address (never either in clear),
--    and refuses after 5 failures per identifier, or per address 100 (an IPv4 address, often shared by
--    a mobile carrier) or 20 (an IPv6 /64, or an unreadable address), in 15 minutes, as SokoSauti's
--    brand_auth_attempts does. Service role only; rows older than 7 days go daily (pg_cron, when the
--    database has it).
--
-- Deploy order: publish the build first, then apply this file. The build creates chats, sends
-- messages and checks staff with the service role, which works before and after 0027; it skips the
-- sign-in throttle (and logs "[config] sign_in_attempts is missing") until this file is applied, and
-- the community normaliser takes no claims until then. An older build against 0027 could neither
-- start a chat nor send a message (it does both with the user's own client): never apply this first.
--
-- Apply by hand (never drizzle-kit migrate), as one transaction: psql -v ON_ERROR_STOP=1 -1 -f
-- 0027_security_week1.sql (or the SQL editor). Record it in drizzle.__drizzle_migrations with
-- created_at = 1792417086287 (its "when" in meta/_journal.json) and hash = the sha256 of this file as
-- committed (sha256sum drizzle/migrations/0027_security_week1.sql), only after it printed COMMIT. It
-- takes brief locks on conversations, conversation_participants, messages, video_normalization_claims
-- (policies, grants, a column) and posts (the holds' foreign key); lock_timeout is 3 s, and a timeout changes
-- nothing: run it again. Safe to re-run. scripts/verify-0027/run.sh builds a local PostgreSQL from the
-- repo's migrations (production's order and grants), applies it twice, and proves every rule as anon,
-- as signed-in users and as the service role, then rolls it back with scripts/verify-0027/down.sql
-- and applies it again.
--
-- Manual verification (as postgres; rolled back):
--   BEGIN;
--   SELECT has_table_privilege('authenticated', 'public.conversation_participants', 'INSERT'),
--          has_table_privilege('authenticated', 'public.conversations', 'INSERT'),
--          has_table_privilege('authenticated', 'public.messages', 'INSERT');              -- f, f, f
--   SELECT has_column_privilege('authenticated', 'public.conversation_participants', 'last_read_at', 'UPDATE'),
--          has_column_privilege('authenticated', 'public.conversation_participants', 'conversation_id', 'UPDATE'); -- t, f
--   SELECT to_regprocedure('public.request_verification(uuid)');                             -- NULL
--   SELECT has_function_privilege('authenticated', 'public.has_role(uuid, public.app_role)', 'EXECUTE'); -- f
--   SELECT public, allowed_mime_types FROM storage.buckets WHERE id = 'normalize-staging';   -- f, {video/mp4}
--   SELECT has_table_privilege('anon', 'public.sign_in_attempts', 'SELECT');                  -- f
--   SELECT has_table_privilege('authenticated', 'public.video_normalization_holds', 'SELECT'); -- f
--   ROLLBACK;
--
-- Rollback: scripts/verify-0027/down.sql (one transaction). It restores 0026's state of the chat
-- policies and grants, the function grants and request_verification, and drops what 0027 added (the
-- staging bucket only when it holds no object). The verify script proves down then up again.

SET LOCAL lock_timeout = '3s';

DO $$
BEGIN
  IF to_regclass('public.conversation_participants') IS NULL
     OR to_regclass('public.video_normalization_claims') IS NULL
     OR to_regclass('public.account_suspensions') IS NULL
     OR to_regprocedure('public.is_conversation_member(uuid, uuid)') IS NULL THEN
    RAISE EXCEPTION '0027 needs the chat tables, video_normalization_claims and 0018: apply them first';
  END IF;
END $$;

-- 1. Chats. -----------------------------------------------------------------------------------------
-- conversations: members read; members of a group rename it; only the service role creates or deletes.
DROP POLICY IF EXISTS conversations_insert_own ON public.conversations;
DROP POLICY IF EXISTS conversations_update_member ON public.conversations;
DROP POLICY IF EXISTS conversations_update_group_member ON public.conversations;
CREATE POLICY conversations_update_group_member ON public.conversations FOR UPDATE TO authenticated
  USING (is_group AND public.is_conversation_member(id, auth.uid()))
  WITH CHECK (is_group AND public.is_conversation_member(id, auth.uid()));
REVOKE ALL ON TABLE public.conversations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.conversations TO authenticated;
GRANT UPDATE (title, avatar_url) ON TABLE public.conversations TO authenticated;
GRANT ALL ON TABLE public.conversations TO service_role;

-- conversation_participants: members read; you move your own read mark; only the service role adds or
-- removes a member.
DROP POLICY IF EXISTS participants_insert ON public.conversation_participants;
DROP POLICY IF EXISTS participants_delete_own ON public.conversation_participants;
DROP POLICY IF EXISTS participants_update_own ON public.conversation_participants;
CREATE POLICY participants_update_own ON public.conversation_participants FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
REVOKE ALL ON TABLE public.conversation_participants FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.conversation_participants TO authenticated;
GRANT UPDATE (last_read_at) ON TABLE public.conversation_participants TO authenticated;
GRANT ALL ON TABLE public.conversation_participants TO service_role;

-- messages: members read; only the service role writes (sendMessage, the SokoSauti relay).
DROP POLICY IF EXISTS messages_insert_member ON public.messages;
REVOKE ALL ON TABLE public.messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.messages TO authenticated;
GRANT ALL ON TABLE public.messages TO service_role;

-- 2. Verification and staff checks. ----------------------------------------------------------------
DROP FUNCTION IF EXISTS public.request_verification(uuid);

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
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END IF;
  END LOOP;
END $$;

-- 3. The community normaliser's staging. -----------------------------------------------------------
-- Private: no public URL. Only MP4, at most 500 MB (MAX_VIDEO_BYTES), the normaliser's output.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('normalize-staging', 'normalize-staging', false, 524288000, ARRAY['video/mp4'])
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The original's length, read by the server when it makes the claim; the copy must match it.
ALTER TABLE public.video_normalization_claims ADD COLUMN IF NOT EXISTS source_duration_ms integer;
ALTER TABLE public.video_normalization_claims
  DROP CONSTRAINT IF EXISTS video_normalization_claims_source_duration_check;
ALTER TABLE public.video_normalization_claims
  ADD CONSTRAINT video_normalization_claims_source_duration_check
  CHECK (source_duration_ms IS NULL OR source_duration_ms BETWEEN 1 AND 21600000);
-- Claims stay service role only (RLS on, no policy); the default table grants go too.
ALTER TABLE public.video_normalization_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.video_normalization_claims FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.video_normalization_claims TO service_role;

-- Posts the community queue leaves alone for a while (review R1): a refused re-encode (refusals counts
-- them; an hour, a day, then 30 days), an original whose length couldn't be read (6 hours), a booked
-- post or an original stored elsewhere (7 days). Only the server reads or writes it.
CREATE TABLE IF NOT EXISTS public.video_normalization_holds (
  post_id uuid PRIMARY KEY REFERENCES public.posts(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('refused', 'unreadable', 'ineligible')),
  refusals integer NOT NULL DEFAULT 0 CHECK (refusals BETWEEN 0 AND 1000),
  hold_until timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS video_normalization_holds_until
  ON public.video_normalization_holds (hold_until);
ALTER TABLE public.video_normalization_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.video_normalization_holds FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.video_normalization_holds TO service_role;

-- True when the signed-in caller holds a live claim and `p_name` is that claim's staging path,
-- <claimed_by>/<post_id>/<claim_token>.mp4. Compared as text: a malformed name is simply false.
CREATE OR REPLACE FUNCTION public.normalize_staging_path_ok(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT auth.uid() IS NOT NULL
     AND p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.mp4$'
     AND EXISTS (
       SELECT 1 FROM public.video_normalization_claims c
        WHERE c.claimed_by = auth.uid()
          AND c.claimed_by::text = split_part(p_name, '/', 1)
          AND c.post_id::text = split_part(p_name, '/', 2)
          AND c.claim_token::text || '.mp4' = split_part(p_name, '/', 3)
          AND c.expires_at > now())
$$;
REVOKE ALL ON FUNCTION public.normalize_staging_path_ok(text) FROM PUBLIC, anon;
-- The storage policy below calls it as the signed-in user.
GRANT EXECUTE ON FUNCTION public.normalize_staging_path_ok(text) TO authenticated, service_role;

-- Upload once, to your own claim's path; read back only your own staged files (the upload API may
-- read the row it wrote). No UPDATE or DELETE: a staged file can't be replaced after the upload, and
-- the server removes it. The suspended_* restrictive policies (0018, 0019) apply to every bucket.
DROP POLICY IF EXISTS normalize_staging_insert_claimed ON storage.objects;
CREATE POLICY normalize_staging_insert_claimed ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'normalize-staging' AND public.normalize_staging_path_ok(name));
DROP POLICY IF EXISTS normalize_staging_read_own ON storage.objects;
CREATE POLICY normalize_staging_read_own ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'normalize-staging' AND (storage.foldername(name))[1] = (auth.uid())::text);

-- 4. The sign-in throttle. -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sign_in_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- HMAC-SHA256 (128 bits, hex) of the lower-cased handle or email as typed, under a server secret.
  subject_hash text NOT NULL CHECK (subject_hash ~ '^[0-9a-f]{32}$'),
  -- The same keyed hash of the visitor's address (IPv6 by its /64), or 'unknown'. Never an address.
  ip_hash text NOT NULL CHECK (ip_hash = 'unknown' OR ip_hash ~ '^[0-9a-f]{32}$'),
  succeeded boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sign_in_attempts_subject_lookup
  ON public.sign_in_attempts (subject_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS sign_in_attempts_ip_lookup
  ON public.sign_in_attempts (ip_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS sign_in_attempts_created_at
  ON public.sign_in_attempts (created_at);
ALTER TABLE public.sign_in_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.sign_in_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.sign_in_attempts TO service_role;
COMMENT ON TABLE public.sign_in_attempts IS
  'unifiedSignIn throttle (0027): keyed hashes only; in 15 minutes 5 failures per identifier, per address 100 (IPv4) or 20 (IPv6 /64, unreadable). Service role only.';

-- Rows older than 7 days go daily at 03:23 UTC (the window is 15 minutes), when pg_cron is there.
DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.unschedule('purge-sign-in-attempts')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-sign-in-attempts');
    PERFORM cron.schedule(
      'purge-sign-in-attempts',
      '23 3 * * *',
      $cron$DELETE FROM public.sign_in_attempts WHERE created_at < now() - interval '7 days'$cron$
    );
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
