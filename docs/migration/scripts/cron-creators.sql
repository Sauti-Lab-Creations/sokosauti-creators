-- Scheduled jobs of the Creators app, for the NEW database.
--
-- WHEN TO RUN
--   Runbook step P4.9, after creators.sokosauti.com answers from the new host.
--   Not earlier. Two of the jobs call that address, and before the switch they would reach the old app.
--
-- BEFORE YOU RUN
--   1. The baseline and the migrations after it are applied. The jobs use their functions and tables.
--   2. pg_cron and pg_net are enabled (step P1.1).
--   3. The vault secret booking_cron_secret exists (step P4.3). Its value is the Worker secret
--      BOOKING_CRON_SECRET. Use a new value, not the one written in the old job. Create it with:
--        SELECT vault.create_secret('<value of BOOKING_CRON_SECRET>', 'booking_cron_secret',
--          'Bearer token of /api/public/cron/booking-invites. Same value as the Worker secret BOOKING_CRON_SECRET.');
--      Type the value there yourself. Do not put it in a file, in a chat or in this script.
--
-- WHAT IT DOES
--   It creates four jobs. A job of the same name is replaced, so the script is safe to run again.
--     booking-invite-emails    every 5 minutes     POST /api/public/cron/booking-invites
--     settle-premium-periods   every 15 minutes    SELECT public.settle_premium_periods()
--     storage-cleanup          every 10 minutes    POST /api/public/storage-cleanup
--     purge-sign-in-attempts   daily at 03:23 UTC  deletes sign_in_attempts rows older than 7 days
--   The two POST jobs read their bearer token from the vault each time they run. No token is written
--   in a job, so cron.job holds no secret. On the old database the token of booking-invite-emails was
--   written in the job in clear text.
--   The vault secret storage_cleanup_secret is made here when it is missing, with a random value, as
--   migration 0016 did on the old database. Only the database needs it: the route asks
--   public.storage_cleanup_token_valid. An existing one is kept.
--   If something is missing, the script stops with a message and changes nothing.
--
-- WHERE THE JOBS COME FROM (docs/migration/01-inventory.md, Creators, pg_cron)
--   settle-premium-periods   drizzle/migrations/0010_premium_lifecycle.sql, the last DO block. Same text.
--   storage-cleanup          drizzle/migrations/0016_creator_account_deletion.sql, the last DO block. Same text.
--   purge-sign-in-attempts   drizzle/migrations/0027_security_week1.sql, the last DO block. Same text.
--   booking-invite-emails    drizzle/migrations/0006_migration.sql holds the first version: no token,
--                            and pg_net's default wait of 5 seconds. The old database was changed by
--                            hand after that, and no file has the change. See the note at the job.
--
-- HOW TO RUN
--   psql "$SUPABASE_CREATORS_DB_URL" -v ON_ERROR_STOP=1 -f docs/migration/scripts/cron-creators.sql
--   Or paste the whole file into the SQL editor of the new project. Run it as postgres.
--
-- CHECK 15 MINUTES LATER (step P4.9)
--   SELECT status_code, created FROM net._http_response ORDER BY created DESC LIMIT 10;        -- all 200
--   SELECT jobid, status, start_time FROM cron.job_run_details ORDER BY start_time DESC LIMIT 10;  -- succeeded
--   SELECT name, last_run_at FROM public.cron_runs;                                            -- moves forward
--   A 401 from booking-invites means booking_cron_secret and BOOKING_CRON_SECRET are not the same value.
--
-- COMPARE WITH THE OLD DATABASE
--   The old database could not be read when this file was written. When it can be read again, run
--   this there. It reads only, and it hides the token:
--     SELECT jobname, schedule, active,
--            regexp_replace(regexp_replace(command, 'Bearer [A-Za-z0-9._~+/=-]{8,}', 'Bearer <hidden>', 'g'),
--                           '\s+', ' ', 'g') AS command
--       FROM cron.job ORDER BY jobname;
--   Compare it with the list this script prints at the end. Expect the same four names and schedules,
--   and the same command for settle-premium-periods, storage-cleanup and purge-sign-in-attempts.
--   For booking-invite-emails expect the same address. If the old job has a timeout_milliseconds,
--   use that number here too.

DO $do$
DECLARE
  v_count integer;
BEGIN
  -- 1. What the jobs need. Stop here, before anything is changed, when a part is missing.
  IF to_regclass('cron.job') IS NULL OR to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'cron-creators: pg_cron is not enabled on this database. Enable it first (runbook P1.1). Nothing was scheduled.';
  END IF;
  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RAISE EXCEPTION 'cron-creators: pg_net is not enabled on this database. Enable it first (runbook P1.1). Nothing was scheduled.';
  END IF;
  IF to_regclass('vault.secrets') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RAISE EXCEPTION 'cron-creators: Supabase Vault is not enabled on this database. Nothing was scheduled.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND p.proname = 'settle_premium_periods'
                    AND p.pronargs = p.pronargdefaults)   -- it can be called with no argument
     OR to_regprocedure('public.storage_cleanup_token_valid(text)') IS NULL
     OR to_regclass('public.sign_in_attempts') IS NULL
     OR to_regclass('public.cron_runs') IS NULL THEN
    RAISE EXCEPTION 'cron-creators: the app schema is not here (settle_premium_periods, storage_cleanup_token_valid, sign_in_attempts or cron_runs is missing). Apply the baseline first. Nothing was scheduled.';
  END IF;

  -- 2. The token of booking-invites. Only the owner has its value, so it cannot be made here.
  SELECT count(*) INTO v_count FROM vault.decrypted_secrets
   WHERE name = 'booking_cron_secret' AND coalesce(decrypted_secret, '') <> '';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'cron-creators: the vault secret booking_cron_secret is missing or empty. Create it first (runbook step P4.3, see the head of this file), then run this script again. Nothing was scheduled.'
      USING HINT = 'SELECT vault.create_secret(''<value of the Worker secret BOOKING_CRON_SECRET>'', ''booking_cron_secret'', ''Bearer token of /api/public/cron/booking-invites'');';
  END IF;
  IF EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'booking_cron_secret' AND decrypted_secret ~ '\s') THEN
    RAISE EXCEPTION 'cron-creators: the vault secret booking_cron_secret has a space or a line break in it. A token has none, so this is not the value of BOOKING_CRON_SECRET. Give it the exact value (dashboard, Vault; or vault.update_secret), then run this script again. Nothing was scheduled.';
  END IF;

  -- 3. The token of storage-cleanup. Only the database needs it, so it is made here when missing.
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'storage_cleanup_secret') THEN
    PERFORM vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'storage_cleanup_secret',
      'Bearer token of /api/public/storage-cleanup. Created by docs/migration/scripts/cron-creators.sql; the cron job and storage_cleanup_token_valid read it.');
    RAISE NOTICE 'cron-creators: made the vault secret storage_cleanup_secret (a random value, kept in the database only)';
  END IF;
  SELECT count(*) INTO v_count FROM vault.decrypted_secrets
   WHERE name = 'storage_cleanup_secret' AND coalesce(decrypted_secret, '') <> '';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'cron-creators: the vault secret storage_cleanup_secret is missing or empty. Nothing was scheduled.'
      USING HINT = 'Delete the empty secret, then run this script again. It makes a new one.';
  END IF;
  IF NOT coalesce(public.storage_cleanup_token_valid(
       (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'storage_cleanup_secret' LIMIT 1)), false) THEN
    RAISE EXCEPTION 'cron-creators: public.storage_cleanup_token_valid does not accept the vault secret storage_cleanup_secret, so the route would answer 401. Nothing was scheduled.';
  END IF;

  -- 4. The jobs. Each one is removed when it exists and then scheduled, as the migrations did.

  -- booking-invite-emails. Two things differ from drizzle 0006, and both follow the old database.
  -- The Authorization header: the old job has it with the token written out (inventory, job 146).
  -- Here the token is read from the vault when the job runs.
  -- The wait of 60 seconds: a run may take up to about 30 seconds, and pg_net gives up after 5 by
  -- default. The route's own header says the scheduler waits 60 seconds, and the commit that
  -- shortened the run says the same (12ed8b3). The old job itself could not be read to confirm it.
  PERFORM cron.unschedule('booking-invite-emails')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'booking-invite-emails');
  PERFORM cron.schedule(
    'booking-invite-emails',
    '*/5 * * * *',
    $cron$ SELECT net.http_post(
       url := 'https://creators.sokosauti.com/api/public/cron/booking-invites',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets
                                         WHERE name = 'booking_cron_secret' LIMIT 1)),
       body := '{}'::jsonb,
       timeout_milliseconds := 60000
     ); $cron$
  );

  PERFORM cron.unschedule('settle-premium-periods')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'settle-premium-periods');
  PERFORM cron.schedule(
    'settle-premium-periods',
    '*/15 * * * *',
    $cron$SELECT public.settle_premium_periods();$cron$
  );

  PERFORM cron.unschedule('storage-cleanup')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'storage-cleanup');
  PERFORM cron.schedule(
    'storage-cleanup',
    '*/10 * * * *',
    $cron$ SELECT net.http_post(
         url := 'https://creators.sokosauti.com/api/public/storage-cleanup',
         headers := jsonb_build_object(
           'Content-Type', 'application/json',
           'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets
                                           WHERE name = 'storage_cleanup_secret' LIMIT 1)),
         body := '{}'::jsonb
       ); $cron$
  );

  PERFORM cron.unschedule('purge-sign-in-attempts')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-sign-in-attempts');
  PERFORM cron.schedule(
    'purge-sign-in-attempts',
    '23 3 * * *',
    $cron$DELETE FROM public.sign_in_attempts WHERE created_at < now() - interval '7 days'$cron$
  );

  -- 5. All four are there and switched on.
  SELECT count(*) INTO v_count FROM cron.job
   WHERE active AND jobname IN ('booking-invite-emails', 'settle-premium-periods', 'storage-cleanup', 'purge-sign-in-attempts');
  IF v_count <> 4 THEN
    RAISE EXCEPTION 'cron-creators: expected 4 active jobs after scheduling, found %. Nothing was scheduled.', v_count;
  END IF;
  RAISE NOTICE 'cron-creators: 4 jobs are scheduled';
END
$do$;

-- The jobs as they are now. No command holds a token, so this list is safe to show.
SELECT jobname, schedule, active, username, regexp_replace(command, '\s+', ' ', 'g') AS command
  FROM cron.job
 ORDER BY jobname;
