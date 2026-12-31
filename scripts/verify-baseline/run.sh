#!/usr/bin/env bash
# Checks on a local PostgreSQL what the new Creators database needs on top of the baseline
# (supabase/migrations/20261107000000_baseline_from_lovable.sql). See README.md.
#   A. supabase/migrations/20261230000000_creator_yearly_launch_promo.sql brings a database built from
#      the baseline to the state the old database reached with
#      drizzle/migrations/0026_creator_yearly_launch_promo.sql. It may be applied again.
#   B. No other drizzle migration made something that the baseline lacks. The old database is rebuilt
#      from the repo's files in production's order and compared with the baseline, file by file.
#   C. docs/migration/scripts/cron-creators.sql makes the four scheduled jobs, may be run again, and
#      stops with a clear message when a part is missing.
#   D. supabase/migrations/20261231000000_brand_handle_guard_reads_request_claims.sql lets the service
#      role through the brand handle guard when the Data API gives its role only in request.jwt.claims,
#      and lets nobody else through. The cases are asked of the baseline's function first.
#   PGHOST=/tmp PGPORT=55432 PGUSER=postgres scripts/verify-baseline/run.sh
# Needs a running PostgreSQL 16 (17 was not tried) that PGUSER reaches as a superuser, psql and coreutils. It
# creates the databases ${DB}_new, ${DB}_old and ${DB}_replay (DB defaults to crvb) and the Supabase
# roles when they are missing. It drops nothing but those three databases, and only with RESET=1, and
# ${DB}_x, an empty database that part D makes and removes.
# This is for a local test server. Never point it at a Supabase project.
# Exits 0 only if every check passed. The databases and the catalog listings (OUT) are kept.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
V21="$REPO/scripts/verify-0021"
BASELINE="$REPO/supabase/migrations/20261107000000_baseline_from_lovable.sql"
NEW_FILE="$REPO/supabase/migrations/20261230000000_creator_yearly_launch_promo.sql"
OLD_FILE="$REPO/drizzle/migrations/0026_creator_yearly_launch_promo.sql"
CRON_FILE="$REPO/docs/migration/scripts/cron-creators.sql"
GUARD_FILE="$REPO/supabase/migrations/20261231000000_brand_handle_guard_reads_request_claims.sql"
APPLY="$REPO/docs/migration/scripts/apply-baseline.sh"
LAST_OLD_SUPABASE=20260908171352   # the last migration the old database got from supabase/migrations
DB="${DB:-crvb}"
case "$DB" in *[!a-z0-9_]*|"") echo "DB must be [a-z0-9_]+"; exit 2;; esac
case "${PGHOST:-}${PGDATABASE:-}" in *supabase*|*pooler*) echo "this is for a local test server, not a Supabase project"; exit 2;; esac
for f in "$BASELINE" "$NEW_FILE" "$OLD_FILE" "$CRON_FILE" "$GUARD_FILE" "$APPLY"; do [ -f "$f" ] || { echo "no such file: $f"; exit 2; }; done
OUT="${OUT:-$(mktemp -d)}"
mkdir -p "$OUT"
N="${DB}_new"; O="${DB}_old"; R="${DB}_replay"

q() { PGOPTIONS="-c client_min_messages=warning" psql -X -q -v ON_ERROR_STOP=1 "$@"; }
one() { q -d "$1" -At -c "$2"; }
ok() { echo "ok   $1"; }
fail() { echo "FAILED: $1"; exit 1; }
catalog() { q -d "$1" -At -F $'\t' -f "$HERE/sql/catalog.sql" > "$2"; }
keys() { cut -f1,2 "$1" | sort -u; }
schema_only() { grep -v $'^rows\t' "$1"; }

fresh() { # database: a Supabase stand-in with nothing of the app in it
  if [ -n "$(q -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$1'")" ]; then
    [ -n "${RESET:-}" ] || { echo "database $1 exists: RESET=1 drops and rebuilds it"; exit 2; }
    q -d postgres -c "DROP DATABASE $1"
  fi
  q -d postgres -c "CREATE DATABASE $1"
  # The stand-in's CREATE PUBLICATION warns about wal_level on a plain server; the log keeps it.
  q -d "$1" -f "$V21/sql/00_platform.sql" > "$OUT/platform-$1.log" 2>&1 || { echo "the platform stand-in failed on $1"; tail -5 "$OUT/platform-$1.log"; exit 1; }
  q -d "$1" -f "$HERE/sql/00_doubles.sql" > /dev/null
}
from_baseline() { # database: built the way the new project was, by docs/migration/scripts/apply-baseline.sh
  fresh "$1"
  mkdir -p "$OUT/root"; ln -sfn "$REPO" "$OUT/root/sokosauti-creators"
  SUPABASE_CREATORS_DB_URL="dbname=$1" REPO_ROOT="$OUT/root" BASELINE_SQL="$BASELINE" \
    bash "$APPLY" creators > "$OUT/apply-$1.log" 2>&1 || { echo "apply-baseline.sh failed on $1"; tail -5 "$OUT/apply-$1.log"; exit 1; }
  # After the data load (runbook P3.3) the sign-up trigger is put back with the baseline's own line.
  grep -m1 '^CREATE TRIGGER on_auth_user_created ' "$BASELINE" | q -d "$1"
}
setup() { # database, file: applied statement by statement
  q -d "$1" -f "$2" > /dev/null 2>&1 || { echo "setup failed in $2"; q -d "$1" -f "$2" 2>&1 | tail -5; exit 1; }
}

echo "new migration:  $NEW_FILE"
echo "sha256:         $(sha256sum "$NEW_FILE" | cut -d' ' -f1)"
echo "drizzle file:   $OLD_FILE ($(sha256sum "$OLD_FILE" | cut -d' ' -f1))"
echo "baseline:       $BASELINE ($(sha256sum "$BASELINE" | cut -d' ' -f1))"
echo "cron script:    $CRON_FILE ($(sha256sum "$CRON_FILE" | cut -d' ' -f1))"
echo "server:         $(q -d postgres -Atc 'SELECT version()')"
echo "listings in:    $OUT"

# ---------------------------------------------------------------------------------------------------
echo "== A: the launch gift on a database built from the baseline"
from_baseline "$N"
line=$(grep '^tables=' "$OUT/apply-$N.log")
echo "     apply-baseline.sh: $line"
case "$line" in "tables=43 (expect 43), functions=69, policies=53, storage_policies=15, buckets=4, publication_tables=8, cron_jobs=0, vault=0") ;; *) fail "A1 the baseline did not build as on the new project";; esac
ok "A1 the baseline builds as on the new project (43 tables, 69 functions, 53 policies, no job, no secret)"

pending=$(basename "$NEW_FILE"); ver=${pending%%_*}
[ "$(one "$N" "SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version > '20261107000000'")" = 0 ] \
  && grep -qx "  $pending" "$OUT/apply-$N.log" \
  || fail "A2 apply-baseline.sh recorded $pending as applied, or did not list it as pending"
ok "A2 apply-baseline.sh records $(one "$N" "SELECT count(*) FROM supabase_migrations.schema_migrations") files up to the baseline and lists $pending as not applied yet"
[ "$(one "$N" "SELECT to_regprocedure('public.redeem_creator_yearly_promo(text,text)') IS NULL")" = t ] || fail "A3 the function is already there"
ok "A3 the baseline has no public.redeem_creator_yearly_promo (version $ver is what adds it)"
catalog "$N" "$OUT/base.txt"

q -d "$N" -1 -f "$NEW_FILE"
catalog "$N" "$OUT/new1.txt"
comm -13 "$OUT/base.txt" "$OUT/new1.txt" > "$OUT/new-added.txt"
comm -23 "$OUT/base.txt" "$OUT/new1.txt" > "$OUT/new-removed.txt"
echo "     what the new file adds to the baseline:"
cut -c1-170 "$OUT/new-added.txt" | sed 's/^/       /'
[ ! -s "$OUT/new-removed.txt" ] && [ "$(wc -l < "$OUT/new-added.txt")" = 3 ] \
  && [ "$(cut -f1 "$OUT/new-added.txt" | paste -sd,)" = "comment,function,function-acl" ] \
  && [ "$(grep -c 'public.redeem_creator_yearly_promo' "$OUT/new-added.txt")" = 3 ] \
  || fail "A4 the new file changed something other than the function, its grants and its comment"
ok "A4 it adds the function, its grants and its comment, and changes nothing else ($(wc -l < "$OUT/new1.txt") catalog facts, row counts included)"

q -d "$N" -1 -f "$NEW_FILE"
catalog "$N" "$OUT/new2.txt"
q -d "$N" -f "$NEW_FILE"
catalog "$N" "$OUT/new3.txt"
cmp -s "$OUT/new1.txt" "$OUT/new2.txt" && cmp -s "$OUT/new1.txt" "$OUT/new3.txt" || fail "A5 a second apply changed the catalog"
ok "A5 applied a second time in one transaction, and a third time statement by statement: the catalog is unchanged"

from_baseline "$O"
q -d "$O" -1 -f "$OLD_FILE"
catalog "$O" "$OUT/old.txt"
if ! diff "$OUT/new1.txt" "$OUT/old.txt" > "$OUT/new-vs-old.diff"; then
  cut -c1-200 "$OUT/new-vs-old.diff"; fail "A6 baseline + new file differs from baseline + drizzle file"
fi
ok "A6 baseline + new file equals baseline + drizzle file: $(wc -l < "$OUT/new1.txt") catalog facts, no difference"

body() { awk '/^CREATE OR REPLACE FUNCTION public\.redeem_creator_yearly_promo/ { f = 1 } f { print } f && /^\$\$;/ { exit }' "$1"; }
[ "$(body "$NEW_FILE" | wc -l)" -gt 20 ] && cmp -s <(body "$NEW_FILE") <(body "$OLD_FILE") || fail "A7 the function text differs between the two files"
ok "A7 the function text is the same in both files, byte for byte ($(body "$NEW_FILE" | wc -l) lines)"

q -d "$N" -f "$V21/sql/02_helpers.sql" > /dev/null
echo "     A8 what the function does (every scenario rolled back):"
q -d "$N" -At -f "$HERE/sql/20_promo.sql" | sed '/^$/d; s/^/     /'
q -d "$N" -At -v new_file="$NEW_FILE" -v old_file="$OLD_FILE" -f "$HERE/sql/21_promo_grants.sql"
catalog "$N" "$OUT/new4.txt"
cmp -s "$OUT/new1.txt" "$OUT/new4.txt" || fail "A8/A9 left something behind"

# ---------------------------------------------------------------------------------------------------
echo "== B: every drizzle migration against the baseline"
fresh "$R"
count=0
for f in "$REPO"/supabase/migrations/*.sql; do
  b=$(basename "$f"); v=${b%%_*}
  [[ "$v" > "$LAST_OLD_SUPABASE" ]] && continue
  setup "$R" "$f"; count=$((count + 1))
  # Lovable's managed email queue had two functions that no file creates; later files change their grants.
  [ "$b" = 20260626194528_email_infra.sql ] && setup "$R" "$HERE/sql/01_email_queue.sql"
done
catalog "$R" "$OUT/replay-before-drizzle.txt"
ORDER="$(ls "$REPO"/drizzle/migrations/00{00..19}_*.sql | xargs -n1 basename)
0021_booked_posts.sql
0023_brand_ad_copies.sql
0026_booked_rights_release.sql
0025_posts_media_shape.sql
0027_security_week1.sql
0026_creator_yearly_launch_promo.sql"
unapplied=$(comm -23 <(ls "$REPO"/drizzle/migrations/*.sql | xargs -n1 basename | sort) <(echo "$ORDER" | sort) | paste -sd' ')
[ "$unapplied" = "0020_posts_location.sql" ] || fail "B0 the drizzle folder has a file this script does not know: $unapplied"
prev="$OUT/replay-before-drizzle.txt"
for m in $ORDER; do
  case "$m" in
    000*|001*) setup "$R" "$REPO/drizzle/migrations/$m" ;;
    *) q -d "$R" -1 -f "$REPO/drizzle/migrations/$m" > /dev/null ;;
  esac
  catalog "$R" "$OUT/replay-after-$m.txt"
  comm -13 <(keys "$prev") <(keys "$OUT/replay-after-$m.txt") > "$OUT/made-by-$m.txt"
  prev="$OUT/replay-after-$m.txt"
done
cp "$prev" "$OUT/replay.txt"
echo "     built the old database: platform stand-in, $count files of supabase/migrations (up to $LAST_OLD_SUPABASE),"
echo "     drizzle $(echo "$ORDER" | wc -l) files in production's order (0020_posts_location is not applied, on purpose)"

schema_only "$OUT/base.txt" > "$OUT/b-base.txt"; schema_only "$OUT/replay.txt" > "$OUT/b-replay.txt"
comm -13 <(keys "$OUT/b-base.txt") <(keys "$OUT/b-replay.txt") > "$OUT/only-replay.txt"   # made by the migrations, not in the baseline
comm -23 <(keys "$OUT/b-base.txt") <(keys "$OUT/b-replay.txt") > "$OUT/only-base.txt"     # in the baseline, made by no migration
comm -12 <(keys "$OUT/b-base.txt") <(keys "$OUT/b-replay.txt") > "$OUT/both.txt"
join -t $'\t' -j1 <(sed $'s/\t/ /' "$OUT/b-base.txt" | sort -t $'\t' -k1,1) <(sed $'s/\t/ /' "$OUT/b-replay.txt" | sort -t $'\t' -k1,1) \
  | awk -F'\t' '$2 != $3 { print $1 }' | sort -u > "$OUT/differs.txt"                       # same name, another definition

echo "     what a drizzle file made that the baseline does not have (a file that is not listed made nothing of the kind):"
: > "$OUT/drizzle-made.txt"
for m in $ORDER; do
  comm -12 "$OUT/made-by-$m.txt" "$OUT/only-replay.txt" > "$OUT/gap-$m.txt"
  [ -s "$OUT/gap-$m.txt" ] || continue
  cat "$OUT/gap-$m.txt" >> "$OUT/drizzle-made.txt"
  printf '       %-40s %s\n' "$m" "$(sed $'s/\t/ /' "$OUT/gap-$m.txt" | cut -c1-90 | paste -sd';' | sed 's/;/; /g')"
done
expect_gaps() { # file, expected "kind name" lines separated by |
  [ "$(sed $'s/\t/ /' "$OUT/gap-$1.txt" | paste -sd'|')" = "$2" ] || fail "B1 $1 made something else than expected: $(sed $'s/\t/ /' "$OUT/gap-$1.txt" | paste -sd'|')"
}
expect_gaps 0006_migration.sql "cron-job booking-invite-emails"
expect_gaps 0010_premium_lifecycle.sql "cron-job settle-premium-periods"
expect_gaps 0016_creator_account_deletion.sql "cron-job storage-cleanup|vault-secret storage_cleanup_secret"
expect_gaps 0027_security_week1.sql "cron-job purge-sign-in-attempts"
expect_gaps 0026_creator_yearly_launch_promo.sql "comment function public.redeem_creator_yearly_promo(pg_catalog.text,pg_catalog.text)|function public.redeem_creator_yearly_promo(_code text, _billing text)|function-acl public.redeem_creator_yearly_promo(_code text, _billing text)"
[ "$(ls "$OUT"/gap-*.txt | xargs wc -l | awk '$2 != "total" && $1 > 0' | wc -l)" = 5 ] || fail "B1 another drizzle file made something the baseline lacks"
ok "B1 five drizzle files made something the baseline lacks: four scheduled jobs and one vault secret (cron-creators.sql makes them, part C) and the launch gift function (the new migration, part A)"

rest=$(comm -23 "$OUT/only-replay.txt" <(sort -u "$OUT/drizzle-made.txt"))
echo "     made by supabase/migrations (not by a drizzle file) and not in the baseline:"
echo "$rest" | sed $'s/\t/ /' | cut -c1-110 | sed 's/^/       /'
bad=$(echo "$rest" | grep -Ev $'^(function|function-acl)\tpublic\\.(delete_email|enqueue_email|move_to_dlq|read_email_batch|email_queue_dispatch|email_queue_wake)\\(' || true)
[ -z "$bad" ] && [ "$(echo "$rest" | wc -l)" = 12 ] || fail "B2 not explained: $bad"
ok "B2 ... only the six functions of the retired email queue (the old database dropped them before the export; nothing calls them)"

echo "     in the baseline and made by no migration file:"
sed $'s/\t/ /' "$OUT/only-base.txt" | cut -c1-110 | sed 's/^/       /'
bad=$(grep -Ev $'^bucket\tcreator-media$|^[a-z-]+\tdrizzle(\\.|$)' "$OUT/only-base.txt" || true)
[ -z "$bad" ] && [ "$(wc -l < "$OUT/only-base.txt")" = 12 ] || fail "B3 not explained: $bad"
ok "B3 ... only the bucket creator-media (made in the dashboard) and drizzle's own bookkeeping table"

q -d "$N" -At -F $'\t' -f "$HERE/sql/functions_code.sql" > "$OUT/code-new.txt"
q -d "$R" -At -F $'\t' -f "$HERE/sql/functions_code.sql" > "$OUT/code-replay.txt"
echo "     same name, another definition:"
sed $'s/\t/ /' "$OUT/differs.txt" | cut -c1-110 | sed 's/^/       /'
nfun=0
while IFS= read -r line; do
  kind=${line%% *}; name=${line#* }
  case "$kind" in
    function)
      a=$(awk -F'\t' -v n="$name" '$1 == n { print $2 }' "$OUT/code-new.txt"); b=$(awk -F'\t' -v n="$name" '$1 == n { print $2 }' "$OUT/code-replay.txt")
      [ -n "$a" ] && [ "$a" = "$b" ] || fail "B4 $name runs different code in the baseline and in the migration files"
      nfun=$((nfun + 1)) ;;
    default-acl)
      strip() { awk -F'\t' -v n="$name" '$1 == "default-acl" && $2 == n { print $3 }' "$1" | tr ',' '\n' | grep -v '^postgres=' | paste -sd,; }
      [ "$(strip "$OUT/b-base.txt")" = "$(strip "$OUT/b-replay.txt")" ] || fail "B4 the default privileges ($name) differ for a role other than postgres" ;;
    *) fail "B4 not explained: $kind $name" ;;
  esac
done < "$OUT/differs.txt"
[ "$nfun" = 11 ] || fail "B4 expected 11 functions whose text differs, found $nfun"
ok "B4 ... 11 functions whose text differs only in comments and empty lines (same code), and the default privileges, which the baseline writes out for postgres itself too"
ok "B  apart from that the two schemas are equal: $(wc -l < "$OUT/both.txt") facts in both, $(( $(wc -l < "$OUT/both.txt") - $(wc -l < "$OUT/differs.txt") )) of them identical"

# ---------------------------------------------------------------------------------------------------
echo "== C: the scheduled jobs (docs/migration/scripts/cron-creators.sql)"
state() { one "$N" "SELECT (SELECT count(*) FROM cron.job) || ' jobs, ' || (SELECT count(*) FROM vault.secrets) || ' secrets'"; }
stops() { # label, text the message must hold, SQL run first in a transaction that is never committed
  local out
  if out=$( { printf 'BEGIN;\n%s\n' "$3"; cat "$CRON_FILE"; } | q -d "$N" 2>&1 > /dev/null ); then fail "$1: the script did not stop"; fi
  grep -qF "$2" <<< "$out" && grep -qF "Nothing was scheduled." <<< "$out" || fail "$1: no clear message. It said: $out"
  [ "$(state)" = "0 jobs, 0 secrets" ] || fail "$1: something was changed ($(state))"
  ok "$1"
}
[ "$(state)" = "0 jobs, 0 secrets" ] || fail "C0 the database is not empty of jobs and secrets"
if out=$(q -d "$N" -f "$CRON_FILE" 2>&1 > /dev/null); then fail "C1 the script ran without booking_cron_secret"; fi
echo "     without the secret it says: $(grep -m1 '^psql.*ERROR' <<< "$out" | sed 's/^.*ERROR: *//')"
grep -qF "the vault secret booking_cron_secret is missing or empty" <<< "$out" && [ "$(state)" = "0 jobs, 0 secrets" ] || fail "C1 no clear message, or something was changed"
ok "C1 without the vault secret booking_cron_secret it stops with that message and changes nothing (no job, no secret)"
stops "C1 a booking_cron_secret with a line break in it: stops, changes nothing" "has a space or a line break in it" \
  "SELECT vault.create_secret(E'abc\ndef', 'booking_cron_secret');"
stops "C1 no pg_cron: stops, changes nothing" "pg_cron is not enabled" "DROP SCHEMA cron CASCADE;"
stops "C1 no pg_net: stops, changes nothing" "pg_net is not enabled" "DROP SCHEMA net CASCADE;"
stops "C1 no vault: stops, changes nothing" "Supabase Vault is not enabled" "DROP SCHEMA vault CASCADE;"
stops "C1 no app schema: stops, changes nothing" "the app schema is not here" "DROP FUNCTION public.settle_premium_periods(uuid);"
stops "C1 a storage_cleanup_secret that is empty: stops, changes nothing" "storage_cleanup_secret is missing or empty" \
  "SELECT vault.create_secret(md5(random()::text), 'booking_cron_secret'); INSERT INTO vault.secrets (name, secret) VALUES ('storage_cleanup_secret', '');"

# A made-up value, never printed. The real one is typed by the owner (runbook P4.3).
one "$N" "SELECT vault.create_secret(md5(random()::text) || md5(random()::text), 'booking_cron_secret', 'made up for this test') IS NOT NULL" > /dev/null
q -d "$N" -f "$CRON_FILE" > "$OUT/cron-run1.txt"
jobs() { one "$N" "SELECT jobname || ' | ' || schedule || ' | active=' || active || ' | ' || username || ' | ' || md5(command) FROM cron.job ORDER BY jobname"; }
secrets() { one "$N" "SELECT md5(string_agg(name || ':' || md5(secret), ',' ORDER BY name)) FROM vault.secrets"; }
jobs > "$OUT/cron-jobs1.txt"; s1=$(secrets)
echo "     the jobs it made (name | schedule | active | owner | md5 of the command):"
sed 's/^/       /' "$OUT/cron-jobs1.txt"
[ "$(one "$N" "SELECT string_agg(jobname || '=' || schedule, ', ' ORDER BY jobname) FROM cron.job WHERE active AND username = 'postgres'")" \
    = "booking-invite-emails=*/5 * * * *, purge-sign-in-attempts=23 3 * * *, settle-premium-periods=*/15 * * * *, storage-cleanup=*/10 * * * *" ] \
  && [ "$(wc -l < "$OUT/cron-jobs1.txt")" = 4 ] || fail "C2 the four jobs are not there with their schedules"
[ "$(one "$N" "SELECT string_agg(name || ' ' || length(secret), ', ' ORDER BY name) FROM vault.secrets")" = "booking_cron_secret 64, storage_cleanup_secret 64" ] || fail "C2 the vault does not hold the two secrets"
ok "C2 with the secret it makes the four jobs, and the vault secret storage_cleanup_secret (64 characters) because it was missing"

q -d "$N" -f "$CRON_FILE" > "$OUT/cron-run2.txt"
jobs > "$OUT/cron-jobs2.txt"
cmp -s "$OUT/cron-jobs1.txt" "$OUT/cron-jobs2.txt" && [ "$(secrets)" = "$s1" ] || fail "C3 a second run changed a job or a secret"
ok "C3 run again: the same four jobs with the same commands, both secrets untouched"

catalog "$N" "$OUT/new-with-jobs.txt"
for j in settle-premium-periods storage-cleanup purge-sign-in-attempts; do
  [ "$(grep -P "^cron-job\t$j\t" "$OUT/new-with-jobs.txt")" = "$(grep -P "^cron-job\t$j\t" "$OUT/replay.txt")" ] || fail "C4 $j is not the job the drizzle file made"
done
ok "C4 settle-premium-periods, storage-cleanup and purge-sign-in-attempts equal the jobs the drizzle files made: schedule and command, byte for byte"
echo "     booking-invite-emails, as drizzle 0006 made it and as the script makes it:"
for f in "$OUT/replay.txt" "$OUT/new-with-jobs.txt"; do grep -P "^cron-job\tbooking-invite-emails\t" "$f" | sed -E 's/^.* command=//; s/ +/ /g' | sed 's/^/       /'; done
[ "$(one "$N" "SELECT count(*) FROM cron.job j, vault.secrets s WHERE position(s.secret in j.command) > 0")" = 0 ] || fail "C4 a job holds a token"
ok "C4 no job holds a token: each one reads the vault when it runs"

q -d "$N" -At -f "$HERE/sql/30_cron_run.sql"
comm -13 "$OUT/new1.txt" "$OUT/new-with-jobs.txt" > "$OUT/cron-added.txt"
comm -23 "$OUT/new1.txt" "$OUT/new-with-jobs.txt" > "$OUT/cron-removed.txt"
[ "$(cut -f1,2 "$OUT/cron-added.txt" | sed $'s/\t/ /' | paste -sd'|')" = "cron-job booking-invite-emails|cron-job purge-sign-in-attempts|cron-job settle-premium-periods|cron-job storage-cleanup|rows cron.job|rows vault.secrets|vault-secret booking_cron_secret|vault-secret storage_cleanup_secret" ] \
  && [ "$(cut -f1,2 "$OUT/cron-removed.txt" | sed $'s/\t/ /' | paste -sd'|')" = "rows cron.job|rows vault.secrets" ] || fail "C6 the script changed something besides the jobs and the secrets"
ok "C6 the script changed nothing in the schema besides the four jobs and the two secrets"

# ---------------------------------------------------------------------------------------------------
echo "== D: the brand handle guard reads the caller's role from request.jwt.claims too"
echo "     migration: $GUARD_FILE"
echo "     sha256:    $(sha256sum "$GUARD_FILE" | cut -d' ' -f1)"
catalog "$N" "$OUT/d0.txt"
grep -qx "  $(basename "$GUARD_FILE")" "$OUT/apply-$N.log" || fail "D1 apply-baseline.sh did not list $(basename "$GUARD_FILE") as not applied yet"
echo "     D1 the baseline's function, asked first (apply-baseline.sh left the migration unapplied; every case rolled back):"
q -d "$N" -At -v phase=old -f "$HERE/sql/40_handle_guard.sql" | sed '/^$/d; s/^/     /'
q -d "$N" -1 -f "$GUARD_FILE" > "$OUT/guard-apply.log" 2>&1 || { cat "$OUT/guard-apply.log"; fail "D2 the migration failed"; }
[ ! -s "$OUT/guard-apply.log" ] || { cat "$OUT/guard-apply.log"; fail "D2 the migration printed something"; }
catalog "$N" "$OUT/d1.txt"
comm -13 "$OUT/d0.txt" "$OUT/d1.txt" > "$OUT/guard-added.txt"
comm -23 "$OUT/d0.txt" "$OUT/d1.txt" > "$OUT/guard-removed.txt"
[ "$(wc -l < "$OUT/guard-added.txt")" = 1 ] && [ "$(wc -l < "$OUT/guard-removed.txt")" = 1 ] \
  && [ "$(cut -f1,2 "$OUT/guard-added.txt")" = $'function\tpublic.protect_brand_profile_handle()' ] \
  && [ "$(cut -f1,2 "$OUT/guard-removed.txt")" = $'function\tpublic.protect_brand_profile_handle()' ] \
  || { cat "$OUT/guard-added.txt" "$OUT/guard-removed.txt" | cut -c1-200; fail "D2 the migration changed something other than the text of public.protect_brand_profile_handle()"; }
[ "$(one "$N" "SELECT pg_get_userbyid(proowner) || ' ' || prosecdef || ' ' || proconfig::text || ' ' || proacl::text FROM pg_proc WHERE oid = 'public.protect_brand_profile_handle()'::regprocedure")" \
  = "$(one "$O" "SELECT pg_get_userbyid(proowner) || ' ' || prosecdef || ' ' || proconfig::text || ' ' || proacl::text FROM pg_proc WHERE oid = 'public.protect_brand_profile_handle()'::regprocedure")" ] \
  || fail "D2 the owner, SECURITY DEFINER, search_path or grants of the function changed"
ok "D2 it applies in one transaction without a notice and changes one catalog fact: the text of public.protect_brand_profile_handle() (owner, SECURITY DEFINER, search_path and grants as in the baseline: $(one "$N" "SELECT proacl::text FROM pg_proc WHERE oid = 'public.protect_brand_profile_handle()'::regprocedure"))"
q -d "$N" -1 -f "$GUARD_FILE"
q -d "$N" -f "$GUARD_FILE"
catalog "$N" "$OUT/d2.txt"
cmp -s "$OUT/d1.txt" "$OUT/d2.txt" || fail "D3 a second apply changed the catalog"
ok "D3 applied a second time in one transaction, and a third time statement by statement: the catalog is unchanged"
echo "     D4 the migration's function (every case rolled back):"
q -d "$N" -At -v phase=new -f "$HERE/sql/40_handle_guard.sql" | sed '/^$/d; s/^/     /'
catalog "$N" "$OUT/d3.txt"
cmp -s "$OUT/d1.txt" "$OUT/d3.txt" || fail "D4 the cases left something behind"
[ "$(one "$N" "SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosrc LIKE '%request.jwt.claim.role%' AND p.prosrc NOT LIKE '%request.jwt.claims%'")" \
  = "protect_profile_sensitive_fields,protect_profile_sensitive_insert" ] || fail "D5 the functions that still read only the older setting are not the two expected"
[ "$(one "$N" "SELECT count(*) FROM pg_proc WHERE proname IN ('protect_profile_sensitive_fields', 'protect_profile_sensitive_insert') AND NOT prosecdef AND prosrc LIKE '%current_user IN (''postgres'', ''supabase_admin'', ''service_role'')%'")" = 2 ] \
  || fail "D5 the two profile guards no longer run with the caller's rights and let the role service_role through"
ok "D5 the two functions that still read only the older setting run with the caller's rights and let the database role service_role through (current_user), so the Data API's service role passes them as before"
X="${DB}_x"
q -d postgres -c "DROP DATABASE IF EXISTS $X" -c "CREATE DATABASE $X"
if q -d "$X" -1 -f "$GUARD_FILE" > "$OUT/guard-empty.log" 2>&1; then fail "D6 the migration ran on a database without the baseline"; fi
grep -qF "Apply the baseline first. Nothing was changed." "$OUT/guard-empty.log" || { cat "$OUT/guard-empty.log"; fail "D6 wrong message"; }
[ "$(one "$X" "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'")" = 0 ] || fail "D6 the refused run left a function behind"
q -d postgres -c "DROP DATABASE $X"
ok "D6 on a database without the baseline it refuses and creates nothing"

echo "ALL CHECKS PASSED. Databases ${N}, ${O}, ${R} and the listings in $OUT are kept."
