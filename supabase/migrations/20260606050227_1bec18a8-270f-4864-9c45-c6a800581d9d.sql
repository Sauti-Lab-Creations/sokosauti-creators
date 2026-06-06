ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS industry text,
  ADD COLUMN IF NOT EXISTS is_hd boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS views integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS posts_industry_idx ON public.posts(industry);
CREATE INDEX IF NOT EXISTS posts_quality_idx ON public.posts(is_hd DESC, created_at DESC);

CREATE OR REPLACE FUNCTION public.increment_post_views(_post_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.posts SET views = views + 1 WHERE id = _post_id;
$$;

GRANT EXECUTE ON FUNCTION public.increment_post_views(uuid) TO anon, authenticated;