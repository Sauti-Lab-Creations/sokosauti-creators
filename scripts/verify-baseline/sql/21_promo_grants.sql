-- Who may run public.redeem_creator_yearly_promo when the schema's default grants are not there.
-- On the old database the service role got EXECUTE from the default privileges of the public schema;
-- the drizzle file itself grants only "authenticated". The new migration names both roles, so the
-- result is the same on a database whose defaults differ. One transaction, rolled back.
-- Needs -v new_file=... and -v old_file=... (the two migration files) and zz.ok.
\set ON_ERROR_STOP 1
BEGIN;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;

DROP FUNCTION public.redeem_creator_yearly_promo(text, text);
\i :new_file
SELECT zz.ok((SELECT string_agg(pg_get_userbyid(a.grantee) || '=' || a.privilege_type, ',' ORDER BY pg_get_userbyid(a.grantee))
                FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = 'public.redeem_creator_yearly_promo(text,text)'::regprocedure)
             = 'authenticated=EXECUTE,postgres=EXECUTE,service_role=EXECUTE',
             'A9 without the default grants the new file still gives: authenticated, postgres, service_role (nobody else)');

DROP FUNCTION public.redeem_creator_yearly_promo(text, text);
\i :old_file
SELECT zz.ok((SELECT string_agg(pg_get_userbyid(a.grantee) || '=' || a.privilege_type, ',' ORDER BY pg_get_userbyid(a.grantee))
                FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = 'public.redeem_creator_yearly_promo(text,text)'::regprocedure)
             = 'authenticated=EXECUTE,postgres=EXECUTE',
             'A9 ... while the drizzle file alone would leave the service role out there');
ROLLBACK;
