
ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS video_normalized BOOLEAN NOT NULL DEFAULT false;
-- Non-video content doesn't need normalization; mark as done to keep worker queue tight.
UPDATE public.posts SET video_normalized = true WHERE type NOT IN ('Video','Reel');
CREATE INDEX IF NOT EXISTS posts_needs_normalization_idx
  ON public.posts (creator_id)
  WHERE video_normalized = false AND type IN ('Video','Reel');
