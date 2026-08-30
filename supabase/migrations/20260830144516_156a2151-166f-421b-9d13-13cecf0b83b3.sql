REVOKE SELECT (billing_email), INSERT (billing_email), UPDATE (billing_email), REFERENCES (billing_email) ON public.profiles FROM authenticated;
REVOKE SELECT (billing_email), INSERT (billing_email), UPDATE (billing_email), REFERENCES (billing_email) ON public.profiles FROM anon;
GRANT SELECT (billing_email), INSERT (billing_email), UPDATE (billing_email) ON public.profiles TO service_role;