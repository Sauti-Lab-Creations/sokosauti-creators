# verify-0021

Proves `drizzle/migrations/0021_booked_posts.sql` (booked posts: `post_bookings`, `create_booked_post`,
`bind_booked_post`, the edit and delete guards on `posts`, `is_booked_media` with its two restrictive storage
policies, `frozen_booked_media` and `release_booked_files`) on a local PostgreSQL before it is applied to
production by hand. It applies the exact bytes of the file with `psql -v ON_ERROR_STOP=1 -1`, twice, and runs
assertions. Any failed assertion stops the run with a non-zero exit.

```sh
PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0021/run.sh             # the file in this checkout, database cr21
RESET=1 DB=cr21 PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0021/run.sh   # drop cr21 first and rebuild it
```

It needs a running PostgreSQL 16 or 17 that `PGUSER` reaches as a superuser, and `psql`. It creates the database
`DB` (default `cr21`) and the Supabase roles when they are missing. It drops nothing but `DB` itself, and only with
`RESET=1`. It prints the sha256 of the file it verified: **run it on the exact file you are about to apply, and
record that hash in `drizzle.__drizzle_migrations`.**

## What it builds

The way earlier creators migrations (0016 to 0019) were checked: `sql/00_platform.sql` stands in for the Supabase
platform (roles, `auth.users` and `auth.uid()` reading both claim styles, `storage.buckets` and `storage.objects`
with RLS and the delete guard, realtime, default privileges), `sql/01_email.sql` for Lovable's email scaffold, then
every file in `supabase/migrations` and drizzle `0000` to `0019` in order: what production has applied (0020,
`posts.location`, is not). `sql/05_production.sql` then asserts that `posts`, `storage_cleanup_queue` and
`account_suspensions` have exactly production's columns and nullability (from `src/integrations/supabase/types.ts`,
which is generated from the live schema, without 0020's `location`), with the 0018 and 0019 suspension triggers and
storage policy. `sql/06_fixture.sql` seeds three creators (one suspended), their posts (an organic carousel, a video
whose trailer a community helper normalised into another folder, a reel the normaliser hasn't reached, a video
pointing at another creator's file) and their objects in `creator-media`.

## What it asserts

- **Before 0021** (`10_pre.sql`): no proof table; a creator deletes their own post and any of their files directly.
- **After 0021** (`20_asserts.sql`, every scenario rolled back): RLS on with no policy, no grant to clients, service
  role only for the functions (`is_booked_media` also for signed-in requests, for the storage policies), SECURITY
  DEFINER with a fixed search path, the constraints; `create_booked_post` (post and row together, the brand from
  SokoSauti, files once each and by role, a retry is a duplicate, another booking refused, the last slot, a wrong
  campaign code, a photo as a reel, a file in another folder, a suspended creator, another creator's id, brand fields
  cut or left out, a location dropped while 0020 is missing, no client may call it); `bind_booked_post` (an existing
  carousel, a helper's trailer left out, a foreign cover, a missing post); the edit guard (caption, brand and cover
  locked; topic, views and watch counters writable; only the creator's own normaliser swap, once (the flag can't be
  set back to re-arm it), on a video or reel and not after approval, which joins `files` and `files_by_role`; the service role untouched; a refunded booking unlocked); the delete guard (a
  signed-in delete refused, deletePost's path stamped, a refunded post the creator's to delete, `unknown` otherwise,
  account deletion through 0016 and through the auth user's cascade); frozen files (the storage policies hide frozen
  files from the creator's delete and update, frozen after a delete until settled, never after a moderator's
  removal, visitors can't ask); the release step (withdrawn, refunded and paid-a-month-ago-unapproved posts released
  and their files queued; approved and unconfirmed ones kept; a moderator's removal never queued; a queued file
  another booked post holds is one the cleanup worker keeps).
- **Second apply**: no row changed, one of each trigger, policy and index, and `20_asserts.sql` passes again.
- **Races** (`race.sh`, committed rows, cleaned up): the last slot taken twice at once (one post, the other
  `type_full`); the same post sent twice at once (made once, the second a duplicate).
