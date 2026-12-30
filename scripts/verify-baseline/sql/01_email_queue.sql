-- Two functions of Lovable's managed email queue. Production had them, and two of the historical
-- migrations change their grants, but no file in the repo creates them. They are empty stand-ins:
-- the baseline has neither (production dropped the queue before the export of 6 Nov 2026).
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION public.email_queue_dispatch() RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE OR REPLACE FUNCTION public.email_queue_wake() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
