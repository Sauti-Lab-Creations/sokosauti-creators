
-- Notifications table
CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('like','comment','follow','subscribe')),
  post_id UUID REFERENCES public.posts(id) ON DELETE CASCADE,
  body TEXT,
  read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users read own notifications" ON public.notifications
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "users update own notifications" ON public.notifications
  FOR UPDATE TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "users delete own notifications" ON public.notifications
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE INDEX notifications_user_created_idx ON public.notifications(user_id, created_at DESC);

-- Add notification preferences + disabled flag to profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS notif_likes BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notif_comments BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notif_follows BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS disabled BOOLEAN NOT NULL DEFAULT false;

-- Triggers to emit notifications
CREATE OR REPLACE FUNCTION public.notify_on_like()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _owner UUID; _pref BOOLEAN;
BEGIN
  SELECT creator_id INTO _owner FROM public.posts WHERE id = NEW.post_id;
  IF _owner IS NULL OR _owner = NEW.user_id THEN RETURN NEW; END IF;
  SELECT notif_likes INTO _pref FROM public.profiles WHERE id = _owner;
  IF _pref IS DISTINCT FROM false THEN
    INSERT INTO public.notifications(user_id, actor_id, type, post_id)
    VALUES (_owner, NEW.user_id, 'like', NEW.post_id);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_notify_like AFTER INSERT ON public.likes
FOR EACH ROW EXECUTE FUNCTION public.notify_on_like();

CREATE OR REPLACE FUNCTION public.notify_on_comment()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _owner UUID; _pref BOOLEAN;
BEGIN
  SELECT creator_id INTO _owner FROM public.posts WHERE id = NEW.post_id;
  IF _owner IS NULL OR _owner = NEW.user_id THEN RETURN NEW; END IF;
  SELECT notif_comments INTO _pref FROM public.profiles WHERE id = _owner;
  IF _pref IS DISTINCT FROM false THEN
    INSERT INTO public.notifications(user_id, actor_id, type, post_id, body)
    VALUES (_owner, NEW.user_id, 'comment', NEW.post_id, LEFT(NEW.body, 140));
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_notify_comment AFTER INSERT ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.notify_on_comment();

CREATE OR REPLACE FUNCTION public.notify_on_follow()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _pref BOOLEAN;
BEGIN
  IF NEW.following_id = NEW.follower_id THEN RETURN NEW; END IF;
  SELECT notif_follows INTO _pref FROM public.profiles WHERE id = NEW.following_id;
  IF _pref IS DISTINCT FROM false THEN
    INSERT INTO public.notifications(user_id, actor_id, type)
    VALUES (NEW.following_id, NEW.follower_id, 'follow');
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_notify_follow AFTER INSERT ON public.follows
FOR EACH ROW EXECUTE FUNCTION public.notify_on_follow();

-- Realtime
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
ALTER PUBLICATION supabase_realtime ADD TABLE public.likes;
ALTER PUBLICATION supabase_realtime ADD TABLE public.comments;
ALTER PUBLICATION supabase_realtime ADD TABLE public.posts;

-- Storage policies for avatar uploads under creator-media bucket, path 'avatars/<uid>/...'
CREATE POLICY "avatars read public" ON storage.objects
  FOR SELECT TO anon, authenticated
  USING (bucket_id = 'creator-media' AND (storage.foldername(name))[1] = 'avatars');

CREATE POLICY "avatars upload own" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'creator-media' AND (storage.foldername(name))[1] = 'avatars'
              AND (storage.foldername(name))[2] = auth.uid()::text);

CREATE POLICY "avatars update own" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'creator-media' AND (storage.foldername(name))[1] = 'avatars'
         AND (storage.foldername(name))[2] = auth.uid()::text);

CREATE POLICY "avatars delete own" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'creator-media' AND (storage.foldername(name))[1] = 'avatars'
         AND (storage.foldername(name))[2] = auth.uid()::text);
