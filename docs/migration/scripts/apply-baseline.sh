#!/bin/bash
# P1.4-P1.9: apply the verified baseline to a TARGET Supabase project over psql (session pooler URL).
# usage: apply-baseline.sh <app: creators|sokosauti>
# needs: SUPABASE_<APP>_DB_URL in the environment (SUPABASE_CREATORS_DB_URL / SUPABASE_SOKOSAUTI_DB_URL)
set -euo pipefail
export PATH=/usr/lib/postgresql/17/bin:$PATH
APP=$1; UP=$(echo $APP | tr a-z A-Z)
eval "URL=\${SUPABASE_${UP}_DB_URL:-}"
[ -n "$URL" ] || { echo "SUPABASE_${UP}_DB_URL not set"; exit 1; }
BASE=/home/user/migration-plan/baseline/$APP/baseline.sql
case $APP in
  creators)  REPO=/home/user/sokosauti-creators; EXTRA_VERSIONS="20260626194528|email_infra"; EXPECT_TABLES=44 ;;
  sokosauti) REPO=/home/user/sokosauti;          EXTRA_VERSIONS="20260425034458|email_infra"; EXPECT_TABLES=107 ;;
esac
Q() { psql "$URL" -v ON_ERROR_STOP=1 -At -c "$1"; }

echo "== target sanity (must be empty)"
n=$(Q "select count(*) from pg_tables where schemaname='public'")
[ "$n" = "0" ] || { echo "target already has $n public tables; refusing"; exit 1; }
Q "select extname from pg_extension where extname in ('pg_cron','pg_net','pgcrypto','uuid-ossp','postgres_fdw') order by 1"

echo "== apply baseline in one transaction"
psql "$URL" -v ON_ERROR_STOP=1 -q --single-transaction -f "$BASE"

echo "== seed migration history so 'supabase db push' sees nothing pending"
{
  echo "insert into supabase_migrations.schema_migrations (version, name) values"
  for f in $(ls $REPO/supabase/migrations/*.sql | xargs -n1 basename); do v=${f%%_*}; nm=${f#*_}; nm=${nm%.sql}; echo "('$v','$nm'),"; done
  echo "('${EXTRA_VERSIONS%%|*}','${EXTRA_VERSIONS#*|}'),"
  echo "('20261107000000','baseline_from_lovable') on conflict (version) do nothing;"
} > /tmp/history-$APP.sql
psql "$URL" -v ON_ERROR_STOP=1 -q -f /tmp/history-$APP.sql
echo "history rows: $(Q "select count(*) from supabase_migrations.schema_migrations")"

echo "== keep auth trigger disabled until P3 data load"
Q "alter table auth.users disable trigger on_auth_user_created"

echo "== verify"
Q "select 'tables='||(select count(*) from pg_tables where schemaname='public')||' (expect $EXPECT_TABLES), functions='||(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public')||', policies='||(select count(*) from pg_policies where schemaname='public')||', storage_policies='||(select count(*) from pg_policies where schemaname='storage')||', buckets='||(select count(*) from storage.buckets)||', publication_tables='||(select count(*) from pg_publication_tables where pubname='supabase_realtime')||', cron_jobs='||(select count(*) from cron.job)||', vault='||(select count(*) from vault.secrets)"
Q "select id, public, file_size_limit from storage.buckets order by 1"
echo "DONE $APP"
