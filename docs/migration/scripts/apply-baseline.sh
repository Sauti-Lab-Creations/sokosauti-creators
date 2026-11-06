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

echo "== apply baseline in one transaction ($BASE)"
psql "$URL" -v ON_ERROR_STOP=1 -q --single-transaction -f "$BASE"

echo "== seed migration history so 'supabase db push' sees nothing pending"
{
  echo "insert into supabase_migrations.schema_migrations (version, name) values"
  for f in $(ls $REPO/supabase/migrations/*.sql | xargs -n1 basename); do v=${f%%_*}; nm=${f#*_}; nm=${nm%.sql}; echo "('$v','$nm'),"; done
  echo "('${EXTRA_VERSIONS%%|*}','${EXTRA_VERSIONS#*|}') on conflict (version) do nothing;"
} > "$WORK/history.sql"
psql "$URL" -v ON_ERROR_STOP=1 -q -f "$WORK/history.sql"
echo "history rows: $(Q "select count(*) from supabase_migrations.schema_migrations") (files: $(ls $REPO/supabase/migrations/*.sql | wc -l) + 1 live-only)"
echo "history rows without a file (expect none):"
Q "select version||' '||coalesce(name,'') from supabase_migrations.schema_migrations where version not in ($(ls $REPO/supabase/migrations/*.sql | xargs -n1 basename | sed -E "s/^([0-9]+)_.*/'\1'/" | paste -sd,) , '${EXTRA_VERSIONS%%|*}')"

echo "== keep auth trigger disabled until P3 data load"
Q "alter table auth.users disable trigger on_auth_user_created"

echo "== verify"
Q "select 'tables='||(select count(*) from pg_tables where schemaname='public')||' (expect $EXPECT_TABLES), functions='||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public')||', policies='||(select count(*) from pg_policies where schemaname='public')||', storage_policies='||(select count(*) from pg_policies where schemaname='storage')||', buckets='||(select count(*) from storage.buckets)||', publication_tables='||(select count(*) from pg_publication_tables where pubname='supabase_realtime')||', cron_jobs='||(select count(*) from cron.job)||', vault='||(select count(*) from vault.secrets)"
Q "select id, public, file_size_limit from storage.buckets order by 1"
rm -rf "$WORK"
echo "DONE $APP"
