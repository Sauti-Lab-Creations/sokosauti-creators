# verify-0025

Proves `drizzle/migrations/0025_posts_media_shape.sql` (create-v3 v3b: `posts.media_width`, `media_height`,
`duration_ms` and `caption_edited_at`, with `posts_media_shape_check` and `posts_duration_check`) on a local
PostgreSQL before it is applied to production by hand. It applies the exact bytes of the file with
`psql -v ON_ERROR_STOP=1 -1`, twice, and runs assertions. Any failed assertion stops the run with a non-zero exit.

```sh
PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0025/run.sh             # the file in this checkout, database cr25
RESET=1 DB=cr25 PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0025/run.sh   # drop cr25 first and rebuild it
```

It needs a running PostgreSQL 16 or 17 that `PGUSER` reaches as a superuser, `psql` and `bc`. It creates the
database `DB` (default `cr25`) and the Supabase roles when they are missing. It drops nothing but `DB` itself, and
only with `RESET=1`. It prints the sha256 of the file it verified: **run it on the exact file you are about to
apply, and record that hash in `drizzle.__drizzle_migrations`** (with `created_at = 1792417084287`).

## What it builds

The same base as `scripts/verify-0021` (whose `00_platform.sql`, `01_email.sql`, `02_helpers.sql`,
`05_production.sql` and `06_fixture.sql` it reuses): the Supabase platform stand-in, every file in
`supabase/migrations` and drizzle `0000` to `0019` in order, production's columns asserted, verify-0021's creators,
posts and files. Then the `0021_booked_posts.sql`, `0023_brand_ad_copies.sql` and `0026_booked_rights_release.sql`
of this checkout, as production has them (production applied 0026 before 0025; 0026 touches none of `posts`).
0020, 0022 and 0024 are not applied; 0025 needs none of them, nor 0026.

## What it asserts

- **Alone** (`sql/05_alone.sql`, rolled back): 0025 applies on drizzle 0000 to 0019 without 0021, 0023 or 0026.
- **Before 0025** (`sql/10_pre.sql`): 0021, 0023 and 0026 are there; none of the four columns or the two CHECKs.
- **Lock timeout** (`lock.sh`, before the first apply): with a reader holding `posts` in an open transaction, 0025
  gives up after its 3 s `lock_timeout` and adds nothing, so the operator just runs it again (L1). And what the
  header says about locks (L2): with the whole file run in one open transaction (then rolled back), `posts` still
  holds ACCESS EXCLUSIVE after both VALIDATEs, and a reader with a 0.5 s `lock_timeout` is turned away: in the
  one-transaction apply, reads and writes of `posts` wait until COMMIT.
- **T0**: applying it changed no posts row (but for the four new NULL columns), no `post_bookings` or cleanup queue
  row, and no trigger, policy, grant or other constraint on `posts`.
- **After 0025** (`sql/20_asserts.sql`, every scenario rolled back):
  - T1 the four columns: integer, integer, integer and timestamptz, nullable, no default; every existing post reads
    NULL (nothing is backfilled).
  - T2 both CHECKs exist and are validated; the shape CHECK names both values on its second branch.
  - T3 a width without a height (and the other way round, on update and on insert) is refused; 0 and 16385 are
    refused; both together within 1 to 16384 are taken and can go back to NULL; a length below 0 or over 6 hours is
    refused; 0, 90.5 s and exactly 6 hours are taken.
  - T4 visitors, creators and the service role can select all four (the table-level grants); creators hold UPDATE;
    a visitor's request reads them and changes none.
  - T5 a creator edits their own caption and stamps `caption_edited_at` with their own session (updatePostCaption's
    path), never another creator's post; the CHECKs hold for their session; 0018's suspension trigger is on INSERT
    only, so the server refuses a suspended account itself.
  - T6 0021's `guard_booked_post_edit` names none of the four: a booked post's caption is still locked (with or
    without `caption_edited_at`), and the four columns lock nothing on their own.
  - T7 the creator's own normaliser swap still goes through on a booked reel with a stored size, is recorded for the
    brand, and keeps the size.
  - T8 `create_booked_post` still makes a booked post and leaves the four NULL; createPost's follow-up update with
    the service role sets them.
- **Second apply** (T9): nothing changed, one of each CHECK, and `20_asserts.sql` passes again.
- **Rollback** (T10, rolled back): the statements in the file's own header drop the columns and the CHECKs and
  leave `posts` as it was before 0025.

## Why the shape CHECK differs from the spec's text

The spec wrote `(media_width IS NULL AND media_height IS NULL) OR (media_width BETWEEN 1 AND 16384 AND
media_height BETWEEN 1 AND 16384)`. With only one value set, the second branch is `true AND NULL`, which is NULL,
and a CHECK accepts NULL, so a half pair got in. The migration adds `media_width IS NOT NULL AND media_height IS
NOT NULL` to that branch; T3 proves the half pair is refused.
