-- Defense-in-depth: hide full media URL column from client Data API. 
-- Only service_role (server admin) can read posts.media_url; entitlement check happens in server fn.
REVOKE SELECT (media_url) ON public.posts FROM anon, authenticated;
