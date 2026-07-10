
-- Revoke public/anon EXECUTE on all SECURITY DEFINER functions, then grant to
-- authenticated + service_role only. Trigger-only functions get service_role only.

-- Trigger / internal-only functions (never called via PostgREST RPC)
REVOKE ALL ON FUNCTION public.email_queue_dispatch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.email_queue_wake() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_comment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_like() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_follow() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_on_subscribe() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_profile_from_grant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_sensitive_fields() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.read_email_batch(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_email(text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.move_to_dlq(text, text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_email(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activate_paid_grant(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;

-- User-facing RPCs — signed-in users only
REVOKE ALL ON FUNCTION public.is_handle_available(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_handle_available(text) TO authenticated;

REVOKE ALL ON FUNCTION public.claim_beta50_slot(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_beta50_slot(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.request_verification(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.cancel_premium(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_premium(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.beta50_slots_remaining() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.beta50_slots_remaining() TO authenticated;

REVOKE ALL ON FUNCTION public.approved_verified_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approved_verified_count() TO authenticated;

REVOKE ALL ON FUNCTION public.increment_post_views(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO authenticated;
