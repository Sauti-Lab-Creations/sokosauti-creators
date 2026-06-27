WITH wiped AS (
  DELETE FROM public.premium_grants
  WHERE grant_type ILIKE 'free%' OR grant_type = 'beta50'
  RETURNING creator_id
)
UPDATE public.profiles p
SET is_premium = false,
    premium_expires_at = NULL,
    verified = false
WHERE p.id IN (SELECT creator_id FROM wiped)
  AND NOT EXISTS (
    SELECT 1 FROM public.premium_grants g
    WHERE g.creator_id = p.id AND g.is_active = true AND g.grant_type = 'paid'
  );

DELETE FROM public.promo_redemptions
WHERE code ILIKE 'betacreator-50';
