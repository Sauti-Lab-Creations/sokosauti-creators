CREATE TABLE IF NOT EXISTS public.post_views (
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, viewer_id)
);

GRANT SELECT, INSERT ON public.post_views TO authenticated;
GRANT ALL ON public.post_views TO service_role;

ALTER TABLE public.post_views ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Viewers can record their own views" ON public.post_views
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = viewer_id);
CREATE POLICY "Viewers can read their own views" ON public.post_views
  FOR SELECT TO authenticated USING (auth.uid() = viewer_id);

CREATE OR REPLACE FUNCTION public.increment_post_views(_post_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _viewer uuid := auth.uid();
  _inserted boolean := false;
BEGIN
  IF _viewer IS NULL THEN
    -- Anonymous: count once per session-less call (still increments)
    UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
    RETURN;
  END IF;

  INSERT INTO public.post_views (post_id, viewer_id)
  VALUES (_post_id, _viewer)
  ON CONFLICT (post_id, viewer_id) DO NOTHING;

  GET DIAGNOSTICS _inserted = ROW_COUNT;
  IF _inserted THEN
    UPDATE public.posts SET views = COALESCE(views, 0) + 1 WHERE id = _post_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_post_views(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO anon, authenticated, service_role;