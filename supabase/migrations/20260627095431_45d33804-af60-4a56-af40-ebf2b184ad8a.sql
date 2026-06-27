REVOKE EXECUTE ON FUNCTION public.increment_post_views(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO authenticated;