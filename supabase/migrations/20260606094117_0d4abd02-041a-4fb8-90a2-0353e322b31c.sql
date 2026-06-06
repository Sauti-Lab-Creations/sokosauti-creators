
-- posts: drop public read, restrict to authenticated. Public pages read via server fns (admin client).
DROP POLICY IF EXISTS posts_read_all ON public.posts;
CREATE POLICY posts_read_authenticated ON public.posts
  FOR SELECT TO authenticated USING (true);
REVOKE SELECT ON public.posts FROM anon;

-- profiles: same — server fns expose only safe columns to anon visitors.
DROP POLICY IF EXISTS profiles_read_all ON public.profiles;
CREATE POLICY profiles_read_authenticated ON public.profiles
  FOR SELECT TO authenticated USING (true);
REVOKE SELECT ON public.profiles FROM anon;
