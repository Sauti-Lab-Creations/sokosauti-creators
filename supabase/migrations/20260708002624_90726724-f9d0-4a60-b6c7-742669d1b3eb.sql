
-- Attach notification triggers (functions already exist but were never wired up)
DROP TRIGGER IF EXISTS trg_notify_on_like ON public.likes;
CREATE TRIGGER trg_notify_on_like
  AFTER INSERT ON public.likes
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_like();

DROP TRIGGER IF EXISTS trg_notify_on_comment ON public.comments;
CREATE TRIGGER trg_notify_on_comment
  AFTER INSERT ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_comment();

DROP TRIGGER IF EXISTS trg_notify_on_follow ON public.follows;
CREATE TRIGGER trg_notify_on_follow
  AFTER INSERT ON public.follows
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_follow();

DROP TRIGGER IF EXISTS trg_notify_on_subscribe ON public.subscriptions;
CREATE TRIGGER trg_notify_on_subscribe
  AFTER INSERT ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_subscribe();

-- Public handle availability check used by the signup form (case-insensitive)
CREATE OR REPLACE FUNCTION public.is_handle_available(_handle text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE lower(handle) = lower(_handle)
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_handle_available(text) TO anon, authenticated;

-- Helpful indexes for engagement ranking + search
CREATE INDEX IF NOT EXISTS idx_likes_post_id ON public.likes(post_id);
CREATE INDEX IF NOT EXISTS idx_comments_post_id ON public.comments(post_id);
CREATE INDEX IF NOT EXISTS idx_posts_created_at ON public.posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_handle_lower ON public.profiles(lower(handle));
CREATE INDEX IF NOT EXISTS idx_profiles_display_lower ON public.profiles(lower(display_name));
