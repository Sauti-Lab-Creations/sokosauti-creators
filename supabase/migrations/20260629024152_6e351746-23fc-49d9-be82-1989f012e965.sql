REVOKE EXECUTE ON FUNCTION public.approved_verified_count() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approved_verified_count() TO service_role;

REVOKE EXECUTE ON FUNCTION public.beta50_slots_remaining() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.beta50_slots_remaining() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.increment_post_views(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO authenticated, service_role;