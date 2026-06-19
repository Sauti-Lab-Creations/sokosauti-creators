
-- 1) Prevent privilege escalation on profiles by attaching the existing guard trigger
DROP TRIGGER IF EXISTS protect_profile_sensitive_fields_trg ON public.profiles;
CREATE TRIGGER protect_profile_sensitive_fields_trg
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_sensitive_fields();

-- 2) Lock down Realtime channel subscriptions
ALTER TABLE IF EXISTS realtime.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can join own notif channel" ON realtime.messages;
CREATE POLICY "Users can join own notif channel"
  ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    realtime.topic() = ('notif:' || auth.uid()::text)
    OR realtime.topic() LIKE 'post-metrics:%'
  );

DROP POLICY IF EXISTS "Users can send to own notif channel" ON realtime.messages;
CREATE POLICY "Users can send to own notif channel"
  ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    realtime.topic() = ('notif:' || auth.uid()::text)
    OR realtime.topic() LIKE 'post-metrics:%'
  );

-- 3) Revoke EXECUTE from anon/public on user-callable SECURITY DEFINER functions
REVOKE EXECUTE ON FUNCTION public.request_verification(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.approved_verified_count() FROM anon;
-- increment_post_views may be called by anon (anonymous viewers), so keep its grant intact
