
-- 1) Attach trigger enforcing protected profile fields (function already exists)
DROP TRIGGER IF EXISTS trg_protect_profile_sensitive_fields ON public.profiles;
CREATE TRIGGER trg_protect_profile_sensitive_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_sensitive_fields();

-- 2) Revoke anonymous execute on SECURITY DEFINER view-increment functions.
REVOKE EXECUTE ON FUNCTION public.increment_post_views(uuid) FROM anon, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.increment_post_views(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid, text) TO authenticated;
