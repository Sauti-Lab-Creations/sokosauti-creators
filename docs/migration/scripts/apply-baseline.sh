#!/bin/bash
# P1.4-P1.9: apply the verified baseline to a TARGET Supabase project over psql (session pooler URL).
# usage: apply-baseline.sh <app: creators|sokosauti>
# needs: SUPABASE_<APP>_DB_URL in the environment (SUPABASE_CREATORS_DB_URL / SUPABASE_SOKOSAUTI_DB_URL)
# optional: BASELINE_SQL=<path> to apply a file other than the committed supabase/migrations/20261107000000_baseline_from_lovable.sql
#           REPO_ROOT=<path> when the repos are not under /home/user
set -euo pipefail
export PATH=/usr/lib/postgresql/17/bin:$PATH   # psql >= 16 is enough; the target itself is PG 17
APP=$1; UP=$(echo $APP | tr a-z A-Z)
eval "URL=\${SUPABASE_${UP}_DB_URL:-}"
[ -n "$URL" ] || { echo "SUPABASE_${UP}_DB_URL not set"; exit 1; }
case $APP in
  creators)  REPO=${REPO_ROOT:-/home/user}/sokosauti-creators; EXTRA_VERSIONS="20260626194528|email_infra";          EXPECT_TABLES=43 ;;
  sokosauti) REPO=${REPO_ROOT:-/home/user}/sokosauti;          EXTRA_VERSIONS="20260425034458|email_infra"; EXPECT_TABLES=107 ;;
  *) echo "usage: $0 creators|sokosauti"; exit 1 ;;
esac
# The baseline built by build-baseline.sh is committed in the repo; the build directory only exists on the machine that ran it.
BASE=${BASELINE_SQL:-/home/user/migration-plan/baseline/$APP/baseline.sql}
[ -f "$BASE" ] || BASE=$REPO/supabase/migrations/20261107000000_baseline_from_lovable.sql
[ -f "$BASE" ] || { echo "baseline not found: $BASE"; exit 1; }
BASEVER=20261107000000   # the version of the committed baseline file, in both repos
WORK=$(mktemp -d)
Q() { psql "$URL" -v ON_ERROR_STOP=1 -At -c "$1"; }

echo "== target sanity (must be empty)"
n=$(Q "select count(*) from pg_tables where schemaname='public'")
[ "$n" = "0" ] || { echo "target already has $n public tables; refusing"; exit 1; }
Q "select extname from pg_extension where extname in ('pg_cron','pg_net','pgcrypto','uuid-ossp','postgres_fdw') order by 1"
SRVVER=$(Q "show server_version_num")
if [ "$SRVVER" -lt 170000 ]; then
  # local proof on PG < 17 only: drop the PG 17 transaction_timeout GUC and the MAINTAIN privilege from the dump
  grep -v '^SET transaction_timeout' "$BASE" | sed -E 's/,MAINTAIN\b//; s/\bMAINTAIN,//' > "$WORK/baseline.sql"; BASE=$WORK/baseline.sql
fi

# Supabase gives anon/authenticated/service_role everything on whatever postgres creates in public (pg_default_acl).
# pg_dump only writes grants on top of the built-in defaults, so without this every table, function and sequence
# the source had kept from those roles would come out open to them. The baseline's own DEFAULT ACL blocks (after
# its last GRANT) put the platform defaults back before the transaction commits.
cat > "$WORK/prelude.sql" <<'SQL'
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
SQL

echo "== apply baseline in one transaction ($BASE)"
psql "$URL" -v ON_ERROR_STOP=1 -q --single-transaction -f "$WORK/prelude.sql" -f "$BASE"

echo "== seed migration history for the files the baseline covers (up to $BASEVER)"
# A file with a later version is a real migration that the baseline does not contain. It is NOT recorded
# here: recording it would mark it as applied without running it. It stays pending and is listed below.
COVERED=$(ls $REPO/supabase/migrations/*.sql | xargs -n1 basename | awk -v b="$BASEVER" '{ v = $0; sub(/_.*/, "", v); if (v <= b) print }')
PENDING=$(ls $REPO/supabase/migrations/*.sql | xargs -n1 basename | awk -v b="$BASEVER" '{ v = $0; sub(/_.*/, "", v); if (v > b) print }')
{
  echo "insert into supabase_migrations.schema_migrations (version, name) values"
  for f in $COVERED; do v=${f%%_*}; nm=${f#*_}; nm=${nm%.sql}; echo "('$v','$nm'),"; done
  echo "('${EXTRA_VERSIONS%%|*}','${EXTRA_VERSIONS#*|}') on conflict (version) do nothing;"
} > "$WORK/history.sql"
psql "$URL" -v ON_ERROR_STOP=1 -q -f "$WORK/history.sql"
echo "history rows: $(Q "select count(*) from supabase_migrations.schema_migrations") (files: $(echo "$COVERED" | wc -l) + 1 live-only)"
echo "history rows without a file (expect none):"
Q "select version||' '||coalesce(name,'') from supabase_migrations.schema_migrations where version not in ($(ls $REPO/supabase/migrations/*.sql | xargs -n1 basename | sed -E "s/^([0-9]+)_.*/'\1'/" | paste -sd,) , '${EXTRA_VERSIONS%%|*}')"
echo "migrations after the baseline, NOT applied yet (apply them now, oldest first, with 'supabase db push'):"
if [ -n "$PENDING" ]; then echo "$PENDING" | sed 's/^/  /'; else echo "  (none)"; fi

echo "== keep the auth trigger off until P3 data load"
# postgres may not ALTER auth.users (owned by supabase_auth_admin) but holds TRIGGER on it, so the trigger is dropped;
# after the P3 load re-create it with the baseline's line:
#   CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
Q "drop trigger on_auth_user_created on auth.users"

echo "== verify"
Q "select 'tables='||(select count(*) from pg_tables where schemaname='public')||' (expect $EXPECT_TABLES), functions='||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public')||', policies='||(select count(*) from pg_policies where schemaname='public')||', storage_policies='||(select count(*) from pg_policies where schemaname='storage')||', buckets='||(select count(*) from storage.buckets)||', publication_tables='||(select count(*) from pg_publication_tables where pubname='supabase_realtime')||', cron_jobs='||(select count(*) from cron.job)||', vault='||(select count(*) from vault.secrets)"
Q "select id, public, file_size_limit from storage.buckets order by 1"
rm -rf "$WORK"
echo "DONE $APP"
