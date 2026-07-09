-- 1) Attach the existing protection trigger to profiles so RLS UPDATE cannot escalate privileges.
DROP TRIGGER IF EXISTS trg_protect_profile_sensitive_fields ON public.profiles;
CREATE TRIGGER trg_protect_profile_sensitive_fields
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.protect_profile_sensitive_fields();

-- 2) Lock down SECURITY DEFINER function execution.
-- Baseline: revoke EXECUTE from PUBLIC and anon on every listed function,
-- then re-grant only to the roles that legitimately need it.

-- Server-only (service role): payment activation and internal email queue plumbing.
REVOKE ALL ON FUNCTION public.activate_paid_grant(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_paid_grant(uuid, text, integer, text) TO service_role;

REVOKE ALL ON FUNCTION public.email_queue_dispatch() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_queue_dispatch() TO service_role;

REVOKE ALL ON FUNCTION public.read_email_batch(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_email_batch(text, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.delete_email(text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_email(text, bigint) TO service_role;

REVOKE ALL ON FUNCTION public.move_to_dlq(text, text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_to_dlq(text, text, bigint, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.enqueue_email(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_email(text, jsonb) TO service_role;

-- Trigger-only functions: not intended to be RPC-callable.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.email_queue_wake() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_comment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_like() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_follow() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_subscribe() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_profile_from_grant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_sensitive_fields() FROM PUBLIC, anon, authenticated;

-- Authenticated-only user actions.
REVOKE ALL ON FUNCTION public.claim_beta50_slot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_beta50_slot(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.request_verification(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancel_premium(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_premium(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.increment_post_views(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO anon, authenticated, service_role;
-- ^ increment_post_views is intentionally callable by anon (anonymous viewers count once per call);
--   the function itself is safe and takes only a post id.

-- Public helpers that must remain callable pre-signup / on landing pages.
REVOKE ALL ON FUNCTION public.is_handle_available(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_handle_available(text) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.approved_verified_count() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approved_verified_count() TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.beta50_slots_remaining() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.beta50_slots_remaining() TO anon, authenticated, service_role;