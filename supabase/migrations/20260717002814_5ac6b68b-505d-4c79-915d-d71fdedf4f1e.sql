CREATE OR REPLACE FUNCTION public.record_post_view(
  _post_id uuid,
  _viewer_id uuid DEFAULT NULL,
  _anon_key text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _inserted integer := 0;
  _views integer := 0;
BEGIN
  IF _viewer_id IS NOT NULL THEN
    INSERT INTO public.post_views (post_id, viewer_id)
    VALUES (_post_id, _viewer_id)
    ON CONFLICT (post_id, viewer_id) DO NOTHING;
    GET DIAGNOSTICS _inserted = ROW_COUNT;
  ELSIF _anon_key IS NOT NULL AND length(_anon_key) >= 8 THEN
    INSERT INTO public.post_anon_views (post_id, anon_key)
    VALUES (_post_id, _anon_key)
    ON CONFLICT (post_id, anon_key) DO NOTHING;
    GET DIAGNOSTICS _inserted = ROW_COUNT;
  END IF;

  IF _inserted > 0 THEN
    UPDATE public.posts
    SET views = (
      SELECT count(*)::integer FROM public.post_views WHERE post_id = _post_id
    ) + (
      SELECT count(*)::integer FROM public.post_anon_views WHERE post_id = _post_id
    )
    WHERE id = _post_id
    RETURNING views INTO _views;
  ELSE
    SELECT COALESCE(views, 0) INTO _views
    FROM public.posts
    WHERE id = _post_id;
  END IF;

  RETURN COALESCE(_views, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.record_post_view(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_post_view(uuid, uuid, text) TO service_role;

UPDATE public.posts p
SET views = COALESCE(v.signed_views, 0) + COALESCE(a.anon_views, 0)
FROM (
  SELECT p0.id,
    (SELECT count(*)::integer FROM public.post_views pv WHERE pv.post_id = p0.id) AS signed_views
  FROM public.posts p0
) v
LEFT JOIN (
  SELECT post_id, count(*)::integer AS anon_views
  FROM public.post_anon_views
  GROUP BY post_id
) a ON a.post_id = v.id
WHERE p.id = v.id
  AND p.views IS DISTINCT FROM COALESCE(v.signed_views, 0) + COALESCE(a.anon_views, 0);