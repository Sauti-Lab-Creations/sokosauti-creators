REVOKE SELECT ON public.profiles FROM authenticated;

GRANT SELECT (
  id, handle, display_name, bio, avatar_url, verified, tier,
  rate_photo, rate_reel, rate_video, categories, created_at, updated_at,
  is_premium, verification_status, verification_requested_at, verified_at,
  accepted_privacy_at, accepted_terms_at, notif_likes, notif_comments,
  notif_follows, disabled, instagram_handle, tiktok_handle, x_handle,
  instagram_followers, tiktok_followers, x_followers, premium_expires_at,
  niche, region, city, languages, cover_url, handle_updated_at
) ON public.profiles TO authenticated;

GRANT ALL ON public.profiles TO service_role;