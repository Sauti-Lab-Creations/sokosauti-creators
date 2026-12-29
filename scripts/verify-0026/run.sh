#!/usr/bin/env bash
# Verifies drizzle/migrations/0026_booked_rights_release.sql (owner decision D7) on a local PostgreSQL
# built the way earlier creators migrations were checked (scripts/verify-0021, scripts/verify-0023): a
# Supabase platform stand-in, then the repo's own migrations in order (supabase/migrations, drizzle
# 0000..0019, what production has applied), with production's columns asserted, then 0021_booked_posts
# and 0023_brand_ad_copies (0026 needs both; 0020, 0022, 0024 and 0025 are not applied). See README.md.
#   PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0026/run.sh [path/to/0026_booked_rights_release.sql]
# Needs a running PostgreSQL 16 or 17 that PGUSER reaches as a superuser, and psql. It creates the
# database DB (default d7_cr26) and the Supabase roles when they are missing. It drops nothing but DB
# itself, and only with RESET=1. 0026 is applied twice with psql -v ON_ERROR_STOP=1 -1. Exits 0 only if
# every assertion passed; the database is kept for inspection.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
V21="$REPO/scripts/verify-0021"
V23="$REPO/scripts/verify-0023"
SQL_ARG="${1:-$REPO/drizzle/migrations/0026_booked_rights_release.sql}"
SQL_FILE="$(cd "$(dirname "$SQL_ARG")" && pwd)/$(basename "$SQL_ARG")"
[ -f "$SQL_FILE" ] || { echo "no such file: $SQL_FILE"; exit 2; }
DB="${DB:-d7_cr26}"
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

echo "== P0: production's columns (src/integrations/supabase/types.ts)"
q -d "$DB" -f "$V21/sql/02_helpers.sql" > /dev/null
q -d "$DB" -f "$V23/sql/02_helpers.sql" > /dev/null
q -d "$DB" -f "$HERE/sql/02_helpers.sql" > /dev/null
q -d "$DB" -f "$V21/sql/05_production.sql"
q -d "$DB" -f "$HERE/sql/05_production.sql"
q -d "$DB" -f "$V21/sql/06_fixture.sql" > /dev/null

echo "== apply 0021 and 0023 (the files in this checkout), with verify-0023's booked posts between them"
q -d "$DB" -1 -f "$REPO/drizzle/migrations/0021_booked_posts.sql" > /dev/null
echo "   0021 sha256 $(sha256sum "$REPO/drizzle/migrations/0021_booked_posts.sql" | cut -d' ' -f1)"
q -d "$DB" -f "$V23/sql/06_fixture.sql" > /dev/null
q -d "$DB" -1 -f "$REPO/drizzle/migrations/0023_brand_ad_copies.sql" > /dev/null
echo "   0023 sha256 $(sha256sum "$REPO/drizzle/migrations/0023_brand_ad_copies.sql" | cut -d' ' -f1)"
q -d "$DB" -f "$HERE/sql/06_fixture.sql" > /dev/null

echo "== P: before 0026"
q -d "$DB" -f "$HERE/sql/10_pre.sql"

echo "== apply 0026, one transaction: psql -v ON_ERROR_STOP=1 -1 -f"
q -d "$DB" -1 -f "$SQL_FILE"
echo "== T: after 0026 (every scenario rolled back unless it says so)"
q -d "$DB" -f "$HERE/sql/20_asserts.sql"
q -d "$DB" -Atc "SELECT zz.take26('after1')" > /dev/null

echo "== T30: apply 0026 a second time (safe to re-run)"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.take26('after2')" > /dev/null
q -d "$DB" -At \
  -c "SELECT zz.ok(zz.same('after1', 'after2'), 'T30 the second run changed no row of post_bookings, collab_escrow_state (payout_paid_at too), storage_cleanup_queue or content_reports')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.collab_escrow_state'::regclass AND tgname = 'stamp_escrow_payout_paid_at') = 1, 'T30 still one payout stamp trigger')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_attribute WHERE attrelid = 'public.collab_escrow_state'::regclass AND attname = 'payout_paid_at' AND NOT attisdropped) = 1, 'T30 still one payout_paid_at column')"
echo "== T30: every check again after the second run"
q -d "$DB" -f "$HERE/sql/20_asserts.sql" > /dev/null
echo "ok   T30 20_asserts.sql passes again"

echo "== T31: races (committed rows)"
bash "$HERE/race.sh" "$DB"

echo "ALL CHECKS PASSED  (sha256 $(sha256sum "$SQL_FILE" | cut -d' ' -f1))"
