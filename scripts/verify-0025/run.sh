#!/usr/bin/env bash
# Verifies drizzle/migrations/0025_posts_media_shape.sql on a local PostgreSQL built the way earlier
# creators migrations were checked (scripts/verify-0021): a Supabase platform stand-in, then the repo's
# own migrations in order (supabase/migrations, drizzle 0000..0019, what production has applied), with
# production's columns asserted, then 0021_booked_posts, 0023_brand_ad_copies and
# 0026_booked_rights_release (production applied 0026 before 0025). 0020, 0022 and 0024 are not
# applied. See README.md.
#   PGHOST=/tmp PGPORT=55419 PGUSER=postgres scripts/verify-0025/run.sh [path/to/0025_posts_media_shape.sql]
# Needs a running PostgreSQL 16 or 17 that PGUSER reaches as a superuser, psql and bc. It creates the
# database DB (default cr25) and the Supabase roles when they are missing. It drops nothing but DB
# itself, and only with RESET=1. 0025 is applied twice with psql -v ON_ERROR_STOP=1 -1. Exits 0 only if
# every assertion passed; the database is kept for inspection.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
V21="$REPO/scripts/verify-0021"
SQL_ARG="${1:-$REPO/drizzle/migrations/0025_posts_media_shape.sql}"
SQL_FILE="$(cd "$(dirname "$SQL_ARG")" && pwd)/$(basename "$SQL_ARG")"
[ -f "$SQL_FILE" ] || { echo "no such file: $SQL_FILE"; exit 2; }
DB="${DB:-cr25}"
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

echo "== A: 0025 on drizzle 0000..0019 alone (rolled back)"
q -d "$DB" -v sqlfile="$SQL_FILE" -f "$HERE/sql/05_alone.sql"

echo "== apply 0021, 0023 and 0026 (the files in this checkout), as production has them"
q -d "$DB" -1 -f "$REPO/drizzle/migrations/0021_booked_posts.sql" > /dev/null
q -d "$DB" -1 -f "$REPO/drizzle/migrations/0023_brand_ad_copies.sql" > /dev/null
q -d "$DB" -1 -f "$REPO/drizzle/migrations/0026_booked_rights_release.sql" > /dev/null
echo "   0021 sha256 $(sha256sum "$REPO/drizzle/migrations/0021_booked_posts.sql" | cut -d' ' -f1)"
echo "   0023 sha256 $(sha256sum "$REPO/drizzle/migrations/0023_brand_ad_copies.sql" | cut -d' ' -f1)"
echo "   0026 sha256 $(sha256sum "$REPO/drizzle/migrations/0026_booked_rights_release.sql" | cut -d' ' -f1)"

echo "== P: before 0025"
q -d "$DB" -f "$HERE/sql/10_pre.sql"
q -d "$DB" -Atc "SELECT zz.take25('before')" > /dev/null

echo "== L: the lock timeout"
bash "$HERE/lock.sh" "$DB" "$SQL_FILE"

echo "== apply 0025, one transaction: psql -v ON_ERROR_STOP=1 -1 -f"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.take25('after1')" > /dev/null
q -d "$DB" -At \
  -c "SELECT zz.ok(zz.same('before', 'after1'), 'T0 0025 changed no row of posts (but for the four new NULL columns), post_bookings or the queue, and no trigger, policy, grant or other constraint on posts')"
echo "== T: after 0025 (every scenario rolled back)"
q -d "$DB" -f "$HERE/sql/20_asserts.sql"

echo "== T9: apply 0025 a second time (safe to re-run)"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.take25('after2')" > /dev/null
q -d "$DB" -At \
  -c "SELECT zz.ok(zz.same('after1', 'after2'), 'T9 the second run changed nothing the first had left')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_media_shape_check') = 1 AND (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.posts'::regclass AND conname = 'posts_duration_check') = 1, 'T9 still one of each CHECK')" \
  -c "SELECT zz.ok((SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.posts'::regclass AND contype = 'c' AND conname LIKE 'posts_%check%' AND conname NOT IN ('posts_media_shape_check', 'posts_duration_check') AND pg_get_constraintdef(oid) ~ '(media_width|duration_ms)') = 0, 'T9 and no stray copy under another name')"
echo "== T9: every check again after the second run"
q -d "$DB" -f "$HERE/sql/20_asserts.sql" > /dev/null
echo "ok   T9 20_asserts.sql passes again"

echo "== T10: the rollback in the file's header (rolled back)"
ROLLBACK_SQL="$(awk '/^-- Rollback/{on=1; next} on && /^--   /{sub(/^--   /, ""); print; next} on{exit}' "$SQL_FILE")"
[ -n "$ROLLBACK_SQL" ] || { echo "FAILED: T10 no rollback statements in the header"; exit 1; }
q -d "$DB" -At <<SQL
BEGIN;
$ROLLBACK_SQL
SELECT zz.ok(zz.cols25() = '' AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.posts'::regclass AND conname IN ('posts_media_shape_check', 'posts_duration_check')),
             'T10 the header''s rollback drops the four columns and both CHECKs');
SELECT zz.ok(zz.take25('rolled') = (SELECT digest FROM zz.snap WHERE name = 'before'), 'T10 and leaves posts as it was before 0025');
ROLLBACK;
SQL

echo "ALL CHECKS PASSED  (sha256 $(sha256sum "$SQL_FILE" | cut -d' ' -f1))"
