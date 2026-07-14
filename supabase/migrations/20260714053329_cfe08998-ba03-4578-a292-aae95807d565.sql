
CREATE TABLE IF NOT EXISTS public.post_anon_views (
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  anon_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, anon_key)
);

GRANT ALL ON public.post_anon_views TO service_role;
ALTER TABLE public.post_anon_views ENABLE ROW LEVEL SECURITY;
-- No policies: table is only touched via SECURITY DEFINER RPC.

CREATE OR REPLACE FUNCTION public.increment_post_views(_post_id uuid, _anon_key text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _viewer uuid := auth.uid();
  _inserted bigint := 0;
BEGIN
  IF _viewer IS NOT NULL THEN
    INSERT INTO public.post_views (post_id, viewer_id)
    VALUES (_post_id, _viewer)
    ON CONFLICT (post_id, viewer_id) DO NOTHING;
    GET DIAGNOSTICS _inserted = ROW_COUNT;
    IF _inserted > 0 THEN
      UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
    END IF;
    RETURN;
  END IF;

  IF _anon_key IS NULL OR length(_anon_key) < 8 THEN
    -- No stable anon identifier; do nothing to prevent inflation from refreshes.
    RETURN;
  END IF;

  INSERT INTO public.post_anon_views (post_id, anon_key)
  VALUES (_post_id, _anon_key)
  ON CONFLICT (post_id, anon_key) DO NOTHING;
  GET DIAGNOSTICS _inserted = ROW_COUNT;
  IF _inserted > 0 THEN
    UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_post_views(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO anon, authenticated;
