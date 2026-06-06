
-- Tighten storage read: media is served via signed URLs (bypasses RLS), so restrict direct reads to owners.
DROP POLICY IF EXISTS creator_media_read ON storage.objects;
CREATE POLICY creator_media_read_own ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'creator-media' AND (auth.uid())::text = (storage.foldername(name))[1]);

-- Restrict subscription visibility to the parties involved (subscriber or creator).
DROP POLICY IF EXISTS subs_read_all ON public.subscriptions;
CREATE POLICY subs_read_own_or_creator ON public.subscriptions
  FOR SELECT TO authenticated
  USING (auth.uid() = subscriber_id OR auth.uid() = creator_id);

-- Lock down SECURITY DEFINER RPC: only authenticated callers may increment views.
REVOKE ALL ON FUNCTION public.increment_post_views(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO authenticated;
