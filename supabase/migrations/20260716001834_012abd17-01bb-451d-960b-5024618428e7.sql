
-- Revoke anon EXECUTE on privileged SECURITY DEFINER functions.
-- These must only run for authenticated users (or via service_role / SQL RPCs
-- gated by auth.uid() inside the function body).
REVOKE EXECUTE ON FUNCTION public.claim_beta50_slot(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cancel_premium(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.activate_paid_grant(uuid, text, integer, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.request_verification(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.approved_verified_count() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.beta50_slots_remaining() FROM PUBLIC, anon;

-- Ensure authenticated + service_role retain access.
GRANT EXECUTE ON FUNCTION public.claim_beta50_slot(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_premium(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_paid_grant(uuid, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.request_verification(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approved_verified_count() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.beta50_slots_remaining() TO authenticated, service_role;
