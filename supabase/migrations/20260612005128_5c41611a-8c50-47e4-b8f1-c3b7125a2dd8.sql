
-- Add slides column for multi-photo posts
ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS slides text[] NOT NULL DEFAULT '{}';

-- Saves table (bookmarks)
CREATE TABLE IF NOT EXISTS public.saves (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, post_id)
);
GRANT SELECT, INSERT, DELETE ON public.saves TO authenticated;
GRANT ALL ON public.saves TO service_role;
ALTER TABLE public.saves ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users manage own saves" ON public.saves FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Comments: allow public read so threads are visible on post detail
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='comments' AND policyname='comments are public') THEN
    CREATE POLICY "comments are public" ON public.comments FOR SELECT TO anon, authenticated USING (true);
  END IF;
END $$;
GRANT SELECT ON public.comments TO anon;
