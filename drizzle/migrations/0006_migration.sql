-- lovable-cron-fallback-reviewed: external brand app does not push booking.created; polling its relay is the only way to detect new invites
CREATE TABLE public.booking_invite_emails (
  booking_id text PRIMARY KEY,
  creator_id uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.booking_invite_emails TO service_role;
ALTER TABLE public.booking_invite_emails ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.cron_runs (
  name text PRIMARY KEY,
  last_run_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.cron_runs TO service_role;
ALTER TABLE public.cron_runs ENABLE ROW LEVEL SECURITY;

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.unschedule('booking-invite-emails') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'booking-invite-emails');
SELECT cron.schedule(
  'booking-invite-emails',
  '*/5 * * * *',
  $$ SELECT net.http_post(
       url := 'https://creators.sokosauti.com/api/public/cron/booking-invites',
       headers := '{"Content-Type":"application/json"}'::jsonb,
       body := '{}'::jsonb
     ); $$
);