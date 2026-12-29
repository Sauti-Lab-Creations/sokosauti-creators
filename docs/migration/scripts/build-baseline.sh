#!/bin/bash
# Build a squashed baseline migration for one app from its Lovable pg_dump export,
# then prove it on a fresh local DB that simulates the Supabase platform schemas.
# usage: build-baseline.sh <app> <dump> <extra-schemas e.g. "drizzle">
set -euo pipefail
export PATH=/usr/lib/postgresql/17/bin:$PATH
APP=$1; DUMP=$2; EXTRA=${3:-drizzle}
OUT=/home/user/migration-plan/baseline/$APP; mkdir -p $OUT
PSQL="su postgres -c"
SRC=${APP}_src; BASE=${APP}_base

echo "== 1. raw schema (public + $EXTRA), owners dropped, ACLs kept"
NS="-n public"; for s in $EXTRA; do NS="$NS -n $s"; done
pg_restore --schema-only --no-owner $NS -f $OUT/raw.sql "$DUMP"

echo "== 2. filter"
python3 - "$OUT/raw.sql" "$OUT/baseline.sql" "$EXTRA" <<'EOF'
import re,sys
src,dst=sys.argv[1],sys.argv[2]
out=[]; dropped={}
def drop(k): dropped[k]=dropped.get(k,0)+1
for line in open(src):
    s=line.rstrip('\n')
    if s.startswith('\\restrict') or s.startswith('\\unrestrict'): drop('psql-meta'); continue
    if re.match(r'^(GRANT|REVOKE) .*\b(sandbox_exec|supabase_privileged_role)\b', s): drop('acl-custom-role'); continue
    if re.match(r'^ALTER DEFAULT PRIVILEGES .*\b(sandbox_exec|supabase_privileged_role)\b', s): drop('defpriv-custom-role'); continue
    if re.match(r'^CREATE POLICY .* TO (sandbox_exec|supabase_privileged_role)\b', s): drop('policy-custom-role'); continue
    if re.match(r'^CREATE SCHEMA public;', s): drop('create-schema-public'); continue
    if re.match(r'^COMMENT ON SCHEMA public ', s): drop('comment-schema-public'); continue
    if re.match(r'^(CREATE SERVER|CREATE USER MAPPING|CREATE FOREIGN TABLE)', s): drop('fdw'); continue
    out.append(s)
hdr=['-- Squashed baseline generated from Lovable Cloud export; see migration-plan/02-runbook.md P1']+['CREATE SCHEMA IF NOT EXISTS %s;'%x for x in sys.argv[3].split()]
open(dst,'w').write('\n'.join(hdr+out)+'\n')
print('dropped:',dropped)
EOF

echo "== 3. append platform-side objects extracted from the dump"
pg_restore --schema-only --no-owner -f $OUT/full-schema.sql "$DUMP"
{
  echo; echo "-- ===== storage buckets (export bucket excluded) ====="
  $PSQL "psql -p 5433 -d $SRC -Atc \"select format('INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types) VALUES (%L,%L,%L,%s,%s) ON CONFLICT (id) DO NOTHING;', id,name,public,coalesce(file_size_limit::text,'NULL'),coalesce(quote_literal(allowed_mime_types::text)||'::text[]','NULL')) from storage.buckets where id not like 'database_export%' order by id\""
  echo; echo "-- ===== storage.objects / realtime.messages policies and auth trigger (whole statements via TOC) ====="
  pg_restore -l "$DUMP" | grep -E ' POLICY storage objects | POLICY realtime messages | TRIGGER auth users ' | grep -vE 'sandbox_exec|supabase_privileged_role' > $OUT/platform-objects.list
  pg_restore --no-owner -L $OUT/platform-objects.list -f - "$DUMP" | grep -vE '^(\\restrict|\\unrestrict|SET |SELECT pg_catalog.set_config)' | grep -vE '^CREATE POLICY .* TO (sandbox_exec|supabase_privileged_role)\b'
} >> $OUT/baseline.sql
echo "baseline: $(wc -l < $OUT/baseline.sql) lines, $(du -h $OUT/baseline.sql | cut -f1)"

echo "== 4. fresh DB simulating the Supabase platform (auth/storage/realtime/extensions DDL from the dump, no data)"
$PSQL "psql -p 5433 -qc 'drop database if exists $BASE'"; $PSQL "psql -p 5433 -qc 'create database $BASE'"
pg_restore -l "$DUMP" > $OUT/toc.txt
grep -vE 'TABLE DATA|SEQUENCE SET| EXTENSION - (pg_cron|pg_net|pgmq|supabase_vault)|COMMENT - EXTENSION (pg_cron|pg_net|pgmq|supabase_vault)| SCHEMA - (cron|net|pgmq|vault|pgbouncer|graphql|graphql_public|public|drizzle|backup) |ACL - SCHEMA (cron|net|vault|graphql|graphql_public|public|drizzle|backup)| (cron|net|pgmq|vault|graphql|graphql_public|pgbouncer|public|drizzle|backup) |EVENT TRIGGER|PUBLICATION TABLE|FOREIGN DATA WRAPPER|SERVER|USER MAPPING| realtime messages_20| POLICY |TRIGGER auth users ' $OUT/toc.txt > $OUT/platform.list
$PSQL "psql -p 5433 -d $BASE -qc 'create schema if not exists extensions; create extension pgcrypto schema extensions; create extension \"uuid-ossp\" schema extensions; create extension pg_stat_statements schema extensions' " 2>&1 | grep -v NOTICE || true
chown postgres $OUT/*.list "$DUMP" 2>/dev/null || true
$PSQL "pg_restore -p 5433 -d $BASE --no-owner -L $OUT/platform.list '$DUMP'" > $OUT/platform-restore.log 2>&1 || true
echo "platform restore errors (excluding sandbox_exec grants): $(grep 'error:' $OUT/platform-restore.log | grep -vc sandbox_exec || true)"; grep 'error:' $OUT/platform-restore.log | grep -v sandbox_exec | sed 's/.*ERROR:  //' | sort | uniq -c | sort -rn | head -5

echo "== 5. apply baseline with psql (ON_ERROR_STOP)"
chown postgres $OUT/baseline.sql
if $PSQL "psql -p 5433 -d $BASE -v ON_ERROR_STOP=1 -q -f $OUT/baseline.sql" > $OUT/apply.log 2>&1; then echo "APPLY OK"; else echo "APPLY FAILED"; tail -5 $OUT/apply.log; fi

echo "== 6. catalog diff $SRC vs $BASE (public + $EXTRA + storage/realtime bits)"
cat > $OUT/catalog.sql <<'EOF'
\pset format unaligned
\pset tuples_only on
select 'table', table_schema||'.'||table_name from information_schema.tables where table_schema in ('public','drizzle') order by 2;
select 'column', table_schema||'.'||table_name||'.'||column_name||':'||data_type||':'||coalesce(column_default,'') ||':'||is_nullable from information_schema.columns where table_schema in ('public','drizzle') order by 2;
select 'function', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')'||':'||md5(pg_get_functiondef(p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','drizzle') and p.prokind in ('f','p') order by 2;
select 'fn-acl', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||'):'||coalesce(array_to_string(array(select x::text from unnest(p.proacl) x where x::text not like 'sandbox_exec%' order by 1),','),'') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 2;
select 'trigger', event_object_schema||'.'||event_object_table||'.'||trigger_name||':'||md5(action_statement) from information_schema.triggers where event_object_schema in ('public','drizzle','auth') group by 2 order by 2;
select 'policy', schemaname||'.'||tablename||'.'||policyname||':'||cmd||':'||coalesce(roles::text,'')||':'||md5(coalesce(qual,'')||coalesce(with_check,'')) from pg_policies where schemaname in ('public','storage','realtime') and roles::text not like '%sandbox_exec%' order by 2;
select 'rls', c.relname||':'||c.relrowsecurity||':'||c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 2;
select 'index', schemaname||'.'||tablename||'.'||indexname||':'||md5(indexdef) from pg_indexes where schemaname in ('public','drizzle') order by 2;
select 'constraint', n.nspname||'.'||r.relname||'.'||c.conname||':'||md5(pg_get_constraintdef(c.oid)) from pg_constraint c join pg_class r on r.oid=c.conrelid join pg_namespace n on n.oid=r.relnamespace where n.nspname in ('public','drizzle') order by 2;
select 'type', n.nspname||'.'||t.typname||':'||coalesce((select string_agg(enumlabel,',' order by enumsortorder) from pg_enum e where e.enumtypid=t.oid),'') from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname='public' and t.typtype in ('e','c','d') order by 2;
select 'view', table_schema||'.'||table_name||':'||md5(view_definition) from information_schema.views where table_schema='public' order by 2;
select 'sequence', schemaname||'.'||sequencename from pg_sequences where schemaname in ('public','drizzle') order by 2;
select 'table-acl', c.relname||':'||coalesce(array_to_string(array(select x::text from unnest(c.relacl) x where x::text not like 'sandbox_exec%' order by 1),','),'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v') order by 2;
select 'replica-identity', c.relname||':'||c.relreplident::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 2;
select 'publication', pubname||'.'||schemaname||'.'||tablename from pg_publication_tables order by 2;
select 'bucket', id||':'||public||':'||coalesce(file_size_limit::text,'')||':'||coalesce(allowed_mime_types::text,'') from storage.buckets where id not like 'database_export%' order by 2;
EOF
chown postgres $OUT/catalog.sql
$PSQL "psql -p 5433 -d $SRC -f $OUT/catalog.sql" > $OUT/catalog-src.txt
$PSQL "psql -p 5433 -d $BASE -f $OUT/catalog.sql" > $OUT/catalog-base.txt
echo "src objects: $(wc -l < $OUT/catalog-src.txt)  base objects: $(wc -l < $OUT/catalog-base.txt)"
if diff $OUT/catalog-src.txt $OUT/catalog-base.txt > $OUT/catalog.diff; then echo "CATALOG IDENTICAL"; else echo "CATALOG DIFF ($(wc -l < $OUT/catalog.diff) lines):"; head -40 $OUT/catalog.diff; fi
