#!/usr/bin/env bash
# Verifies drizzle/migrations/0023_brand_ad_copies.sql on a local PostgreSQL built the way earlier
# creators migrations were checked (scripts/verify-0021): a Supabase platform stand-in, then the repo's
# own migrations in order (supabase/migrations, drizzle 0000..0019, what production has applied), with
# production's columns asserted, then 0021_booked_posts (0023 needs it; 0020 and 0022 are not applied).
# See README.md.
#   PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0023/run.sh [path/to/0023_brand_ad_copies.sql]
# Needs a running PostgreSQL 16 or 17 that PGUSER reaches as a superuser, and psql. It creates the
# database DB (default cr23) and the Supabase roles when they are missing. It drops nothing but DB
# itself, and only with RESET=1. 0023 is applied twice with psql -v ON_ERROR_STOP=1 -1. Exits 0 only if
# every assertion passed; the database is kept for inspection.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
V21="$REPO/scripts/verify-0021"
SQL_ARG="${1:-$REPO/drizzle/migrations/0023_brand_ad_copies.sql}"
SQL_FILE="$(cd "$(dirname "$SQL_ARG")" && pwd)/$(basename "$SQL_ARG")"
[ -f "$SQL_FILE" ] || { echo "no such file: $SQL_FILE"; exit 2; }
DB="${DB:-cr23}"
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
base "$V21/sql/00_platform.sql"
base "$V21/sql/01_email.sql"
for f in "$REPO"/supabase/migrations/*.sql; do base "$f"; done
for f in "$REPO"/drizzle/migrations/00{00..19}_*.sql; do base "$f"; done
echo "== built: platform stand-in, supabase/migrations ($(ls "$REPO"/supabase/migrations/*.sql | wc -l) files), drizzle 0000..0019"

echo "== P0: production's columns (src/integrations/supabase/types.ts, without 0020's location)"
q -d "$DB" -f "$V21/sql/02_helpers.sql" > /dev/null
q -d "$DB" -f "$HERE/sql/02_helpers.sql" > /dev/null
q -d "$DB" -f "$V21/sql/05_production.sql"
q -d "$DB" -f "$V21/sql/06_fixture.sql" > /dev/null

echo "== apply 0021 (the file in this checkout), then the booked posts 0023 copies from"
q -d "$DB" -1 -f "$REPO/drizzle/migrations/0021_booked_posts.sql" > /dev/null
echo "   0021 sha256 $(sha256sum "$REPO/drizzle/migrations/0021_booked_posts.sql" | cut -d' ' -f1)"
q -d "$DB" -f "$HERE/sql/06_fixture.sql" > /dev/null

echo "== P: before 0023"
q -d "$DB" -f "$HERE/sql/10_pre.sql"

echo "== apply 0023, one transaction: psql -v ON_ERROR_STOP=1 -1 -f"
q -d "$DB" -1 -f "$SQL_FILE"
echo "== T: after 0023 (every scenario rolled back unless it says so)"
q -d "$DB" -f "$HERE/sql/20_asserts.sql"
q -d "$DB" -Atc "SELECT zz.take23('after1')" > /dev/null

echo "== T20: apply 0023 a second time (safe to re-run)"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.take23('after2')" > /dev/null
q -d "$DB" -At \
  -c "SELECT zz.ok(zz.same('after1', 'after2'), 'T20 the second run changed no row of brand_ad_copies, post_bookings, storage_cleanup_queue or the bucket')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.brand_ad_copies'::regclass AND NOT tgisinternal) = 2, 'T20 still one of each trigger on brand_ad_copies')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_indexes WHERE tablename = 'brand_ad_copies') = 9, 'T20 still the same nine indexes on brand_ad_copies')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_constraint WHERE conname = 'storage_cleanup_queue_bucket_id_check') = 1, 'T20 still one bucket CHECK on the queue')"
echo "== T20: every check again after the second run"
q -d "$DB" -f "$HERE/sql/20_asserts.sql" > /dev/null
echo "ok   T20 20_asserts.sql passes again"

echo "== T21: races (committed rows)"
bash "$HERE/race.sh" "$DB"

echo "ALL CHECKS PASSED  (sha256 $(sha256sum "$SQL_FILE" | cut -d' ' -f1))"
