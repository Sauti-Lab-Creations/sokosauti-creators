-- Runs each scheduled command once, as pg_cron would, against the test doubles, and checks what it
-- did. One transaction, rolled back. Needs scripts/verify-0021/sql/02_helpers.sql (zz.ok).
-- The doubles keep every net.http_post call in net.calls. No token is printed: the checks compare
-- inside the database.
\set ON_ERROR_STOP 1
BEGIN;

-- Something for the two SQL jobs to work on: one sign-in attempt of 8 days ago, one of today.
INSERT INTO public.sign_in_attempts (subject_hash, ip_hash, created_at) VALUES
  (repeat('a', 32), repeat('b', 32), now() - interval '8 days'),
  (repeat('c', 32), 'unknown', now());

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT jobname, command FROM cron.job ORDER BY jobname LOOP
    EXECUTE r.command;
  END LOOP;
END $$;

SELECT zz.ok((SELECT count(*) FROM net.calls) = 2, 'C5 the four commands ran; two of them made one HTTP call each');
SELECT zz.ok((SELECT c.headers ->> 'Authorization' = 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'booking_cron_secret')
                     AND c.headers ->> 'Content-Type' = 'application/json' AND c.body = '{}'::jsonb AND c.params = '{}'::jsonb
                     AND c.timeout_milliseconds = 60000
                FROM net.calls c WHERE c.url = 'https://creators.sokosauti.com/api/public/cron/booking-invites'),
             'C5 booking-invite-emails posts {} to /api/public/cron/booking-invites with the vault token as bearer and waits 60 s');
SELECT zz.ok((SELECT c.headers ->> 'Authorization' = 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'storage_cleanup_secret')
                     AND c.headers ->> 'Content-Type' = 'application/json' AND c.body = '{}'::jsonb AND c.params = '{}'::jsonb
                     AND c.timeout_milliseconds = 5000
                     AND public.storage_cleanup_token_valid(substr(c.headers ->> 'Authorization', 8))
                FROM net.calls c WHERE c.url = 'https://creators.sokosauti.com/api/public/storage-cleanup'),
             'C5 storage-cleanup posts {} to /api/public/storage-cleanup with a token that storage_cleanup_token_valid accepts');
SELECT zz.ok((SELECT count(*) FROM public.sign_in_attempts) = 1
             AND (SELECT count(*) FROM public.sign_in_attempts WHERE created_at < now() - interval '7 days') = 0,
             'C5 purge-sign-in-attempts removed the attempt of 8 days ago and kept today''s');
SELECT zz.ok(NOT public.storage_cleanup_token_valid('not-the-token') AND NOT public.storage_cleanup_token_valid(''),
             'C5 storage_cleanup_token_valid refuses another token and an empty one');

ROLLBACK;
