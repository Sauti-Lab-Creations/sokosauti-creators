-- 0020: a post's location (create flow redesign, migration M1).
--
-- The composer asks for a place ("Nairobi", "Westlands") and until now dropped it. This keeps it in
-- one nullable text column of 1 to 60 characters. createPost (src/lib/posts.server.ts) refuses a
-- link in it and scrubs it like a caption before writing it. Brands search by city.
--
-- Applied by hand (never drizzle-kit migrate), as one transaction (psql -v ON_ERROR_STOP=1 -1, or
-- the SQL editor). Then record it in drizzle.__drizzle_migrations with created_at = 1792417079287
-- (its "when" in meta/_journal.json) and hash = the sha256 of this file as committed.
--
-- Order: apply it while the build with LOCATION_ENABLED = false is live (that build never names the
-- column), then publish the build that turns LOCATION_ENABLED on (src/components/create/flags.ts).
-- A build that selects location therefore never runs against a database without it.
--
-- Nothing else changes: no RLS, grant, storage path or trigger. The column is covered by the
-- table-level grants on posts like caption, so a creator can edit it on their own posts only
-- (posts_update_own), within the CHECK. The 0018 and 0019 triggers on posts look only at the
-- author. The report evidence snapshot (src/lib/reports.server.ts) copies it as text. Adding the
-- column takes a brief ACCESS EXCLUSIVE lock on posts while the CHECK scans the (all NULL) column.
-- Safe to re-run.
--
-- Manual verification (as postgres):
--   SELECT column_name, data_type, is_nullable FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'posts' AND column_name = 'location';
--   -- expect one row: location, text, YES
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_location_length';
--   -- expect: CHECK (((location IS NULL) OR ((char_length(location) >= 1) AND (char_length(location) <= 60))))
--
-- Rollback (only while the live build has LOCATION_ENABLED = false):
--   ALTER TABLE public.posts DROP COLUMN IF EXISTS location;
--   NOTIFY pgrst, 'reload schema';

ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS location text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_location_length'
  ) THEN
    ALTER TABLE public.posts
      ADD CONSTRAINT posts_location_length
      CHECK (location IS NULL OR char_length(location) BETWEEN 1 AND 60);
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
