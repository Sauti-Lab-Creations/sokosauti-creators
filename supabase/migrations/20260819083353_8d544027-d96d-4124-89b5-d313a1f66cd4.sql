ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS watch_sessions integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS watch_ms bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS watch_completions integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS watch_skips integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.record_watch_session(
  _post_id uuid,
  _watched_ms integer,
  _duration_ms integer,
  _completed boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  w integer := greatest(0, least(coalesce(_watched_ms, 0), 600000));
  d integer := greatest(0, least(coalesce(_duration_ms, 0), 3600000));
  is_skip boolean;
BEGIN
  IF w < 300 THEN
    RETURN;
  END IF;
  -- A "skip" is a session where the viewer bailed within the first 3 seconds
  -- (or before 15% of a short clip) — a strong negative attention signal.
  is_skip := w < 3000 OR (d > 0 AND w::numeric / d < 0.15);

  UPDATE public.posts
     SET watch_sessions = watch_sessions + 1,
         watch_ms = watch_ms + w,
         watch_completions = watch_completions + CASE WHEN coalesce(_completed, false) OR (d > 0 AND w::numeric / d >= 0.85) THEN 1 ELSE 0 END,
         watch_skips = watch_skips + CASE WHEN is_skip THEN 1 ELSE 0 END
   WHERE id = _post_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_watch_session(uuid, integer, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_watch_session(uuid, integer, integer, boolean) TO service_role;