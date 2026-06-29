
-- 1) Restrict access to internal/preference profile columns so that only the
--    owner can read them (via service-role server function `myProfile`).
--    Cross-user joins (handle, display_name, avatar_url, etc.) keep working.
REVOKE SELECT (notif_likes, notif_comments, notif_follows, accepted_privacy_at, accepted_terms_at, disabled)
  ON public.profiles FROM authenticated;
REVOKE SELECT (notif_likes, notif_comments, notif_follows, accepted_privacy_at, accepted_terms_at, disabled)
  ON public.profiles FROM anon;

-- 2) Lock down SECURITY DEFINER functions: revoke EXECUTE from PUBLIC/anon,
--    grant only to authenticated for the ones meant to be user-callable.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef = true
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION public.%I(%s) FROM PUBLIC, anon;', r.proname, r.args);
  END LOOP;
END $$;

-- Re-grant to authenticated for functions explicitly invoked by signed-in users.
GRANT EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_premium(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_beta50_slot(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.beta50_slots_remaining() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.approved_verified_count() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO authenticated, anon;
