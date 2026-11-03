#!/usr/bin/env bash
# Verifies drizzle/migrations/0027_security_week1.sql (audit of 3 Nov 2026: C-1, C-2, C-8, CR-S3,
# CR-S1) on a local PostgreSQL built the way earlier creators migrations were checked
# (scripts/verify-0021, -0025, -0026): a Supabase platform stand-in, then the repo's migrations in
# production's order (supabase/migrations, drizzle 0000..0019, 0021, 0023, 0026, 0025; 0020, 0022 and
# 0024 are not applied), with production's live policies, grants and function ACLs asserted, then
# this file. See README.md.
#   PGHOST=/tmp PGPORT=55427 PGUSER=postgres scripts/verify-0027/run.sh [path/to/0027_security_week1.sql]
# Needs a running PostgreSQL 16 or 17 that PGUSER reaches as a superuser, and psql. It creates the
# database DB (default cr27) and the Supabase roles when they are missing. It drops nothing but DB
# itself, and only with RESET=1. 0027 is applied with psql -v ON_ERROR_STOP=1 -1: twice, then rolled
# back with down.sql, then applied again. Exits 0 only if every assertion passed; the database is kept
# for inspection.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
V21="$REPO/scripts/verify-0021"
SQL_ARG="${1:-$REPO/drizzle/migrations/0027_security_week1.sql}"
SQL_FILE="$(cd "$(dirname "$SQL_ARG")" && pwd)/$(basename "$SQL_ARG")"
DOWN_FILE="$HERE/down.sql"
[ -f "$SQL_FILE" ] || { echo "no such file: $SQL_FILE"; exit 2; }
DB="${DB:-cr27}"
case "$DB" in *[!a-z0-9_]*|"") echo "DB must be [a-z0-9_]+"; exit 2;; esac

q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 "$@"; }
ok() { q -d "$DB" -At -c "$1"; }

echo "migration file: $SQL_FILE"
echo "sha256:         $(sha256sum "$SQL_FILE" | cut -d' ' -f1)"
echo "rollback file:  $DOWN_FILE ($(sha256sum "$DOWN_FILE" | cut -d' ' -f1))"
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
for m in 0021_booked_posts 0023_brand_ad_copies 0026_booked_rights_release 0025_posts_media_shape; do
  q -d "$DB" -1 -f "$REPO/drizzle/migrations/$m.sql" > /dev/null
done
echo "== built: platform stand-in, supabase/migrations ($(ls "$REPO"/supabase/migrations/*.sql | wc -l) files), drizzle 0000..0019, 0021, 0023, 0026, 0025"

q -d "$DB" -f "$V21/sql/02_helpers.sql" > /dev/null
q -d "$DB" -f "$HERE/sql/02_helpers.sql" > /dev/null
echo "== P0: production's live state of what 0027 changes"
q -d "$DB" -f "$HERE/sql/05_production.sql"
q -d "$DB" -f "$HERE/sql/06_fixture.sql" > /dev/null

echo "== H: before 0027, the audit's holes are open here too (rolled back)"
q -d "$DB" -f "$HERE/sql/10_pre.sql"
q -d "$DB" -Atc "SELECT zz.cat27('before'), zz.take27('before')" > /dev/null

echo "== apply 0027, one transaction: psql -v ON_ERROR_STOP=1 -1 -f"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.cat27('after1'), zz.take27('after1')" > /dev/null
echo "== T: after 0027 (every scenario rolled back)"
q -d "$DB" -f "$HERE/sql/20_asserts.sql"

echo "== T9: apply 0027 a second time (safe to re-run)"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.cat27('after2'), zz.take27('after2')" > /dev/null
ok "SELECT zz.ok(zz.same_cat('after1', 'after2'), 'T9 the second run left every policy, grant, function, column, bucket and table as the first did')"
ok "SELECT zz.ok(zz.same('after1', 'after2'), 'T9 ... and changed no row of the chats, the claims or the profiles')"
q -d "$DB" -f "$HERE/sql/20_asserts.sql" > /dev/null
echo "ok   T9 20_asserts.sql passes again"

echo "== D: roll back with down.sql (one transaction)"
q -d "$DB" -1 -f "$DOWN_FILE"
q -d "$DB" -Atc "SELECT zz.cat27('down'), zz.take27('down')" > /dev/null
if ! q -d "$DB" -At -c "SELECT zz.same_cat('before', 'down')" | grep -qx t; then
  echo "the catalog after down.sql differs from before 0027:"
  diff <(q -d "$DB" -At -c "SELECT body FROM zz.cat WHERE name = 'before'") \
       <(q -d "$DB" -At -c "SELECT body FROM zz.cat WHERE name = 'down'") || true
  exit 1
fi
echo "ok   D1 down.sql restored every policy, grant, function body, column and bucket of before 0027"
ok "SELECT zz.ok(zz.same('before', 'down'), 'D1 ... and no row of the chats, the claims or the profiles changed')"
echo "== D2: the holes are back after the rollback (rolled back)"
q -d "$DB" -f "$HERE/sql/10_pre.sql" > /dev/null
echo "ok   D2 10_pre.sql passes again"

echo "== R: apply 0027 again after the rollback"
q -d "$DB" -1 -f "$SQL_FILE"
q -d "$DB" -Atc "SELECT zz.cat27('again')" > /dev/null
ok "SELECT zz.ok(zz.same_cat('after1', 'again'), 'R1 re-applied, the catalog is what the first apply made')"
q -d "$DB" -f "$HERE/sql/20_asserts.sql" > /dev/null
echo "ok   R2 20_asserts.sql passes after down and up"

echo "ALL CHECKS PASSED  (sha256 $(sha256sum "$SQL_FILE" | cut -d' ' -f1))"
