
-- Revoke broad EXECUTE on all SECURITY DEFINER functions in public, then grant narrowly.

-- Trigger-only functions: no direct callers needed.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_on_comment() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_on_like() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_on_follow() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_profile_from_grant() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.protect_profile_sensitive_fields() FROM PUBLIC, anon, authenticated;

-- Email queue plumbing: service_role only.
REVOKE EXECUTE ON FUNCTION public.read_email_batch(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.delete_email(text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.move_to_dlq(text, text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.enqueue_email(text, jsonb) FROM PUBLIC, anon, authenticated;

-- Paid grant activation: only the server (service_role) may call this.
REVOKE EXECUTE ON FUNCTION public.activate_paid_grant(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;

-- User-invoked RPCs: signed-in users only (functions self-check auth.uid()).
REVOKE EXECUTE ON FUNCTION public.request_verification(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.claim_beta50_slot(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.claim_beta50_slot(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.cancel_premium(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.cancel_premium(uuid) TO authenticated;

-- Read-only counters: signed-in users only.
REVOKE EXECUTE ON FUNCTION public.approved_verified_count() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.approved_verified_count() TO authenticated;

REVOKE EXECUTE ON FUNCTION public.beta50_slots_remaining() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.beta50_slots_remaining() TO authenticated;

-- Post view increment: keep callable by both anon and authenticated (public posts).
REVOKE EXECUTE ON FUNCTION public.increment_post_views(uuid) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.increment_post_views(uuid) TO anon, authenticated;
