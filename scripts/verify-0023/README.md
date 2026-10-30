# verify-0023

Proves `drizzle/migrations/0023_brand_ad_copies.sql` (the brands' Ad Manager copies: the private `brand-ads`
bucket, `brand_ad_copies` with its plan, finish, fail and purge functions, the O2 account-deletion stamp, the
cleanup queue's bucket CHECK, the in-use check, `sync_request_log` and 0021's release step with the brand's copy)
on a local PostgreSQL before it is applied to production by hand. It applies the exact bytes of the file with
`psql -v ON_ERROR_STOP=1 -1`, twice, and runs assertions. Any failed assertion stops the run with a non-zero exit.

```sh
PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0023/run.sh             # the file in this checkout, database cr23
RESET=1 DB=cr23 PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0023/run.sh   # drop cr23 first and rebuild it
```

It needs a running PostgreSQL 16 or 17 that `PGUSER` reaches as a superuser, and `psql`. It creates the database
`DB` (default `cr23`) and the Supabase roles when they are missing. It drops nothing but `DB` itself, and only with
`RESET=1`. It prints the sha256 of the file it verified: **run it on the exact file you are about to apply, and
record that hash in `drizzle.__drizzle_migrations`.**

## What it builds

The same base as `scripts/verify-0021` (whose `00_platform.sql`, `01_email.sql`, `02_helpers.sql`,
`05_production.sql` and `06_fixture.sql` it reuses): the Supabase platform stand-in, every file in
`supabase/migrations` and drizzle `0000` to `0019` in order, production's columns asserted, verify-0021's creators,
posts and files. Then the `0021_booked_posts.sql` of this checkout (0023 needs it; 0020 and 0022 are not applied),
and `sql/06_fixture.sql`: creator A's booked reel P7 (approved, live), carousel P8 (approved, then deleted by A,
the withdraw confirmed) and photo P9 (sent back, deleted, withdrawn), all for booking K1 of SokoSauti brand C1,
with their objects in `creator-media`.

## What it asserts

- **Before 0023** (`10_pre.sql`): no table, no bucket; the queue refuses `brand-ads`; 0021's release frees the
  withdrawn P9 and keeps the approved, deleted P8 frozen.
- **After 0023** (`20_asserts.sql`, every scenario rolled back):
  - T1 the bucket: private, 500 MB, named by no storage policy; a signed-in creator can't list, upload or delete
    there (even in their own folder), visitors see nothing, the service role does.
  - T2 RLS on both tables with no policy, no grant to clients; every function SECURITY DEFINER with a fixed search
    path and executable by the service role only; the trigger functions by nobody.
  - T3 constraints: a path-safe brand id, a purged row's time and reason, a creator or the deletion time, the
    creator a profile here, the media kinds, one live copy per delivery (a purged one stays beside a later one).
  - T4 `start_brand_ad_copy`: a new copy, a repeat (one more attempt), a new plan queueing only the stale
    destination, conflicts (another delivery, another brand, a second asset for a delivery), a ready copy answered
    as it is, a purged copy never brought back, destinations outside the copy's folder, `..`, unknown roles and an
    empty plan refused with nothing written.
  - T5 `finish_brand_ad_copy` (only its own plan; files that land after a purge are queued, only from the copy's
    folder) and `fail_brand_ad_copy` (nothing kept, its files queued, planned again later).
  - T6 `purge_brand_ad_copy`: files queued, the row kept as history, a repeat changes nothing, a report hold refuses
    the brand's and the reconcile's purge but not a moderator's (which goes on the `asset.blocked` outbox with its
    report), unknown reasons and notices refused; LATE_COPY: a ready copy's files are due at once, while those of a
    copy purged, failed or re-planned while still copying are queued an hour on (a storage.copy that lands late).
  - T7 the queue takes `brand-ads` and no other new bucket; `brand_ad_paths_in_use`.
  - T8 owner decision O2: the creator's account deletion (0016's `delete_creator_account_data`, and the auth user's
    cascade) keeps the brand's copy, sets its creator to NULL and stamps the time; the account's own files are
    queued, the copy's are not; any other update stamps nothing; a row deleted by hand queues its files.
  - T9 the release step: an approved post the creator deleted stays frozen with no copy, a copy being made or a
    failed one, and is released (its files queued, no longer frozen) once the copy is ready or purged; a moderator's
    removal is still never queued.
  - T10 `sync_request_log`: one row per request id, short routes.
- **Second apply**: no row changed (copies, booked posts, queue, buckets), one of each trigger, the same nine
  indexes, one bucket CHECK, and `20_asserts.sql` passes again.
- **Races** (`race.sh`, committed rows, cleaned up): the same `asset.save` twice at once (one row, both copying);
  two asset ids for one delivery at once (one copy, one conflict); a purge and a finish crossing (the purge wins and
  the files the copy wrote are queued).
