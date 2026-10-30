#!/usr/bin/env bash
# Verifies drizzle/migrations/0021_booked_posts.sql on a local PostgreSQL built the way earlier
# creators migrations were checked: a Supabase platform stand-in, then the repo's own migrations in
# order (supabase/migrations, then drizzle 0000..0019, what production has applied), with production's
# columns asserted before 0021 runs. See README.md.
#   PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0021/run.sh [path/to/0021_booked_posts.sql]
# Needs a running PostgreSQL 16 or 17 that PGUSER reaches as a superuser, and psql. It creates the
# database DB (default cr21) and the Supabase roles when they are missing. It drops nothing but DB
# itself, and only with RESET=1. 0021 is applied twice with psql -v ON_ERROR_STOP=1 -1. Exits 0 only if
# every assertion passed; the database is kept for inspection.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
SQL_ARG="${1:-$REPO/drizzle/migrations/0021_booked_posts.sql}"
SQL_FILE="$(cd "$(dirname "$SQL_ARG")" && pwd)/$(basename "$SQL_ARG")"
[ -f "$SQL_FILE" ] || { echo "no such file: $SQL_FILE"; exit 2; }
DB="${DB:-cr21}"
case "$DB" in *[!a-z0-9_]*|"") echo "DB must be [a-z0-9_]+"; exit 2;; esac

q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "migration file: $SQL_FILE"
echo "sha256:         $(sha256sum "$SQL_FILE" | cut -d' ' -f1)"
echo "server:         $(q -d postgres -Atc 'SELECT version()')"

if [ -n "$(q -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$DB'")" ]; then
  [ -n "${RESET:-}" ] || { echo "database $DB exists: RESET=1 drops and rebuilds it"; exit 2; }
  q -d postgres -c "DROP DATABASE $DB"
fi
q -d postgres -c "CREATE DATABASE $DB"

base() { # file
  q -d "$DB" -f "$1" > /dev/null 2>&1 || { echo "setup failed in $1"; q -d "$DB" -f "$1" 2>&1 | tail -5; exit 1; }
}
base "$HERE/sql/00_platform.sql"
base "$HERE/sql/01_email.sql"
for f in "$REPO"/supabase/migrations/*.sql; do base "$f"; done
for f in "$REPO"/drizzle/migrations/00{00..19}_*.sql; do base "$f"; done
echo "== built: platform stand-in, supabase/migrations ($(ls "$REPO"/supabase/migrations/*.sql | wc -l) files), drizzle 0000..0019"

echo "== P0: production's columns (src/integrations/supabase/types.ts, without 0020's location)"
q -d "$DB" -f "$HERE/sql/02_helpers.sql" > /dev/null
q -d "$DB" -f "$HERE/sql/05_production.sql"
q -d "$DB" -f "$HERE/sql/06_fixture.sql" > /dev/null

echo "== P: before 0021"
q -d "$DB" -f "$HERE/sql/10_pre.sql"

echo "== apply 0021, one transaction: psql -v ON_ERROR_STOP=1 -1 -f"
q -d "$DB" -1 -f "$SQL_FILE"
echo "== T: after 0021 (every scenario rolled back unless it says so)"
q -d "$DB" -f "$HERE/sql/20_asserts.sql"
q -d "$DB" -Atc "SELECT zz.take('after1')" > /dev/null

echo "== T20: apply 0021 a second time (safe to re-run)"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.take('after2')" > /dev/null
q -d "$DB" -At \
  -c "SELECT zz.ok(zz.same('after1', 'after2'), 'T20 the second run changed no row of post_bookings, posts or storage_cleanup_queue')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.posts'::regclass AND NOT tgisinternal AND tgname IN ('guard_booked_post_edit', 'guard_booked_post_delete')) = 2, 'T20 still one of each trigger')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname IN ('booked_media_no_update', 'booked_media_no_delete')) = 2, 'T20 still one of each storage policy')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_indexes WHERE tablename = 'post_bookings') = 8, 'T20 still the same eight indexes on post_bookings')"
echo "== T20: every check again after the second run"
q -d "$DB" -f "$HERE/sql/20_asserts.sql" > /dev/null
echo "ok   T20 20_asserts.sql passes again"

echo "== T21: races (committed rows)"
bash "$HERE/race.sh" "$DB"

echo "ALL CHECKS PASSED  (sha256 $(sha256sum "$SQL_FILE" | cut -d' ' -f1))"
