-- One line per function of the public schema: its name, then a digest of its definition with the
-- comments (-- to the end of the line), the spaces at line ends and the empty lines taken out.
-- Two functions with the same digest here run the same code, whatever their comments say.
-- Read with: psql -X -At -F $'\t' -f functions_code.sql
SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
       md5(regexp_replace(regexp_replace(regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g'),
                                         '[ \t]+(\n|$)', '\1', 'g'),
                          '\n+', E'\n', 'g'))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.prokind <> 'a'
 ORDER BY 1;
