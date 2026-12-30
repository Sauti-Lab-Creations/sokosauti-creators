-- One line per catalog fact: kind, name, detail (tab separated). Two databases have the same schema
-- when these listings are equal. Read with: psql -X -At -F $'\t' -f catalog.sql
-- Covers the schemas public and drizzle, the policies and triggers the app owns on auth, storage and
-- realtime tables, the storage buckets, the default privileges, the realtime publication, the
-- installed extensions (by name), the scheduled jobs, the names of the vault secrets (never a value)
-- and the row count of every table.
-- Privileges are listed one grant at a time and sorted, with the built-in default filled in, so an
-- unset ACL and the same ACL written out compare equal.
WITH acl AS (
  SELECT x.kind, x.name, coalesce((
           SELECT string_agg(g.t, ',' ORDER BY g.t)
             FROM (SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END || '=' || a.privilege_type
                          || CASE WHEN a.is_grantable THEN '*' ELSE '' END || '/' || pg_get_userbyid(a.grantor) AS t
                     FROM aclexplode(x.acl) a) g), '(none)') AS detail
    FROM (
      SELECT 'function-acl' AS kind, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
             coalesce(p.proacl, acldefault('f', p.proowner)) AS acl
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'drizzle')
      UNION ALL
      SELECT 'table-acl', n.nspname || '.' || c.relname, coalesce(c.relacl, acldefault(CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END::"char", c.relowner))
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('public', 'drizzle') AND c.relkind IN ('r', 'v', 'm', 'p', 'f', 'S')
      UNION ALL
      SELECT 'column-acl', n.nspname || '.' || c.relname || '.' || a.attname, a.attacl
        FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('public', 'drizzle') AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
      UNION ALL
      SELECT 'schema-acl', n.nspname, coalesce(n.nspacl, acldefault('n', n.nspowner)) FROM pg_namespace n WHERE n.nspname IN ('public', 'drizzle')
      UNION ALL
      SELECT 'type-acl', n.nspname || '.' || t.typname, coalesce(t.typacl, acldefault('T', t.typowner))
        FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname IN ('public', 'drizzle') AND t.typtype IN ('e', 'd', 'r', 'm')
      UNION ALL
      SELECT 'default-acl', pg_get_userbyid(d.defaclrole) || ' in ' || coalesce(d.defaclnamespace::regnamespace::text, '(every schema)') || ' on ' || d.defaclobjtype::text,
             d.defaclacl
        FROM pg_default_acl d
    ) x
), facts AS (
  SELECT 'schema' AS kind, n.nspname::text AS name, 'owner=' || pg_get_userbyid(n.nspowner) AS detail   -- ::text, or every name is cut at 63 bytes
    FROM pg_namespace n WHERE n.nspname IN ('public', 'drizzle')
  UNION ALL
  SELECT 'table', n.nspname || '.' || c.relname,
         'kind=' || c.relkind::text || ' owner=' || pg_get_userbyid(c.relowner) || ' persistence=' || c.relpersistence::text
         || ' rls=' || c.relrowsecurity || ' force_rls=' || c.relforcerowsecurity || ' replica_identity=' || c.relreplident::text
         || ' options=' || coalesce(c.reloptions::text, '')
         || CASE WHEN c.relkind IN ('v', 'm') THEN ' definition=' || md5(pg_get_viewdef(c.oid)) ELSE '' END
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname IN ('public', 'drizzle') AND c.relkind IN ('r', 'v', 'm', 'p', 'f')
  UNION ALL
  SELECT 'column', n.nspname || '.' || c.relname || '.' || a.attname,
         '#' || (SELECT count(*) FROM pg_attribute b WHERE b.attrelid = a.attrelid AND b.attnum > 0 AND b.attnum <= a.attnum AND NOT b.attisdropped)
         || ' ' || format_type(a.atttypid, a.atttypmod)
         || CASE WHEN a.attnotnull THEN ' not null' ELSE '' END
         || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')
         || CASE WHEN a.attidentity <> '' THEN ' identity=' || a.attidentity::text ELSE '' END
         || CASE WHEN a.attgenerated <> '' THEN ' generated=' || a.attgenerated::text ELSE '' END
         || CASE WHEN a.attcollation <> t.typcollation THEN ' collation=' || a.attcollation::regcollation ELSE '' END
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE n.nspname IN ('public', 'drizzle') AND c.relkind IN ('r', 'v', 'm', 'p', 'f') AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  SELECT 'constraint', n.nspname || '.' || r.relname || '.' || c.conname,
         c.contype::text || ' ' || pg_get_constraintdef(c.oid) || CASE WHEN c.condeferrable THEN ' deferrable' ELSE '' END
    FROM pg_constraint c JOIN pg_class r ON r.oid = c.conrelid JOIN pg_namespace n ON n.oid = r.relnamespace
   WHERE n.nspname IN ('public', 'drizzle')
  UNION ALL
  SELECT 'index', n.nspname || '.' || ic.relname,
         pg_get_indexdef(i.indexrelid) || ' valid=' || i.indisvalid || ' primary=' || i.indisprimary || ' replica_identity=' || i.indisreplident
    FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_namespace n ON n.oid = ic.relnamespace
   WHERE n.nspname IN ('public', 'drizzle')
  UNION ALL
  SELECT 'trigger', n.nspname || '.' || c.relname || '.' || t.tgname, pg_get_triggerdef(t.oid) || ' enabled=' || t.tgenabled::text
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE NOT t.tgisinternal AND n.nspname IN ('public', 'drizzle', 'auth', 'storage', 'realtime')
  UNION ALL
  SELECT 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         'kind=' || p.prokind::text || ' owner=' || pg_get_userbyid(p.proowner) || ' definition='
         || md5(CASE WHEN p.prokind = 'a' THEN 'aggregate ' || p.oid::regprocedure::text ELSE pg_get_functiondef(p.oid) END)
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'drizzle')
  UNION ALL
  SELECT 'policy', p.schemaname || '.' || p.tablename || '.' || p.policyname,
         p.permissive || ' ' || p.cmd || ' to ' || array_to_string(p.roles, ',') || ' using ' || coalesce(p.qual, '(none)') || ' check ' || coalesce(p.with_check, '(none)')
    FROM pg_policies p WHERE p.schemaname IN ('public', 'drizzle', 'storage', 'realtime')
  UNION ALL
  SELECT 'rule', r.schemaname || '.' || r.tablename || '.' || r.rulename, md5(r.definition) FROM pg_rules r WHERE r.schemaname IN ('public', 'drizzle')
  UNION ALL
  SELECT 'type', n.nspname || '.' || t.typname,
         'kind=' || t.typtype::text || ' owner=' || pg_get_userbyid(t.typowner) || ' labels='
         || coalesce((SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid), '')
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
   WHERE n.nspname IN ('public', 'drizzle')
     AND (t.typtype IN ('e', 'd', 'r', 'm') OR (t.typtype = 'c' AND EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind = 'c')))
  UNION ALL
  SELECT 'sequence', s.schemaname || '.' || s.sequencename,
         s.data_type::text || ' start=' || s.start_value || ' min=' || s.min_value || ' max=' || s.max_value || ' step=' || s.increment_by
         || ' cycle=' || s.cycle || ' cache=' || s.cache_size || ' owner=' || s.sequenceowner
         || ' owned_by=' || coalesce((SELECT d.refobjid::regclass::text || '.' || a.attname FROM pg_depend d JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
                                       WHERE d.classid = 'pg_class'::regclass AND d.objid = (quote_ident(s.schemaname) || '.' || quote_ident(s.sequencename))::regclass
                                         AND d.deptype IN ('a', 'i') LIMIT 1), '(none)')
    FROM pg_sequences s WHERE s.schemaname IN ('public', 'drizzle')
  UNION ALL
  SELECT 'statistics', n.nspname || '.' || s.stxname, pg_get_statisticsobjdef(s.oid)
    FROM pg_statistic_ext s JOIN pg_namespace n ON n.oid = s.stxnamespace WHERE n.nspname IN ('public', 'drizzle')
  UNION ALL
  SELECT 'other-objects', o.catalog, o.n::text
    FROM (SELECT 'pg_operator' AS catalog, count(*) AS n FROM pg_operator WHERE oprnamespace IN ('public'::regnamespace, to_regnamespace('drizzle'))
          UNION ALL SELECT 'pg_opclass', count(*) FROM pg_opclass WHERE opcnamespace IN ('public'::regnamespace, to_regnamespace('drizzle'))
          UNION ALL SELECT 'pg_collation', count(*) FROM pg_collation WHERE collnamespace IN ('public'::regnamespace, to_regnamespace('drizzle'))
          UNION ALL SELECT 'pg_conversion', count(*) FROM pg_conversion WHERE connamespace IN ('public'::regnamespace, to_regnamespace('drizzle'))
          UNION ALL SELECT 'pg_ts_config', count(*) FROM pg_ts_config WHERE cfgnamespace IN ('public'::regnamespace, to_regnamespace('drizzle'))
          UNION ALL SELECT 'pg_event_trigger', count(*) FROM pg_event_trigger
          UNION ALL SELECT 'pg_cast (not built in)', count(*) FROM pg_cast WHERE oid >= 16384) o
  UNION ALL
  SELECT 'publication', p.pubname,
         'all_tables=' || p.puballtables || ' insert=' || p.pubinsert || ' update=' || p.pubupdate || ' delete=' || p.pubdelete || ' truncate=' || p.pubtruncate
    FROM pg_publication p
  UNION ALL
  SELECT 'publication-table', t.pubname || ' ' || t.schemaname || '.' || t.tablename, 'columns=' || coalesce(t.attnames::text, '') || ' filter=' || coalesce(t.rowfilter, '')
    FROM pg_publication_tables t
  UNION ALL
  SELECT 'bucket', b.id, 'name=' || b.name || ' public=' || b.public || ' size_limit=' || coalesce(b.file_size_limit::text, '') || ' mime=' || coalesce(b.allowed_mime_types::text, '')
    FROM storage.buckets b
  UNION ALL
  SELECT 'comment', i.type || ' ' || i.identity, md5(d.description) || ' ' || d.description
    FROM pg_description d CROSS JOIN LATERAL pg_identify_object(d.classoid, d.objoid, d.objsubid) i
   WHERE i.schema IN ('public', 'drizzle')
  UNION ALL
  SELECT 'extension', e.extname::text, 'schema=' || e.extnamespace::regnamespace::text FROM pg_extension e
  UNION ALL
  SELECT 'cron-job', j.jobname, 'schedule=' || j.schedule || ' active=' || j.active || ' command_md5=' || md5(j.command) || ' command=' || j.command
    FROM cron.job j
  UNION ALL
  SELECT 'vault-secret', s.name, 'present (the value is never listed)' FROM vault.secrets s
  UNION ALL
  SELECT 'rows', n.nspname || '.' || c.relname,
         (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind = 'r' AND (n.nspname IN ('public', 'drizzle', 'cron', 'vault') OR (n.nspname = 'storage' AND c.relname IN ('buckets', 'objects'))
          OR (n.nspname = 'auth' AND c.relname = 'users'))
  UNION ALL
  SELECT kind, name, detail FROM acl
)
SELECT kind, name, regexp_replace(detail, E'[\\n\\r\\t]+', ' ', 'g') FROM facts ORDER BY kind, name, detail;
