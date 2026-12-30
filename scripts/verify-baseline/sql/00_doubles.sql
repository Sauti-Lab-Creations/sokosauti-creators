-- Test doubles for the parts of a Supabase project that plain PostgreSQL does not have. Run after
-- scripts/verify-0021/sql/00_platform.sql (roles, auth.users, storage, realtime, the default grants).
-- These are NOT pg_cron, pg_net, Supabase Vault or pgmq. They keep the same names and signatures so
-- the repo's SQL runs unchanged, and they record what was asked so a test can read it back.
\set ON_ERROR_STOP 1

-- The auth tables that delete_user_data and the historical migrations name.
CREATE TABLE IF NOT EXISTS auth.identities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, provider text, identity_data jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS auth.sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS auth.refresh_tokens (id bigserial PRIMARY KEY, token text, user_id varchar, session_id uuid, created_at timestamptz DEFAULT now());

-- The history table of the Supabase CLI.
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);

-- Supabase Vault: the secret is kept in clear here. The real one encrypts it.
CREATE SCHEMA vault;
CREATE TABLE vault.secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text UNIQUE,
  description text NOT NULL DEFAULT '',
  secret text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE VIEW vault.decrypted_secrets AS
  SELECT id, name, description, secret, secret AS decrypted_secret, created_at, updated_at FROM vault.secrets;
CREATE FUNCTION vault.create_secret(new_secret text, new_name text DEFAULT NULL, new_description text DEFAULT '', new_key_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO vault.secrets (secret, name, description) VALUES (new_secret, new_name, new_description) RETURNING id
$$;

-- pg_cron: a named job is updated in place when it is scheduled again, and unscheduling a name that
-- does not exist is an error, as in pg_cron 1.3 and later.
CREATE SCHEMA cron;
CREATE TABLE cron.job (
  jobid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  schedule text NOT NULL,
  command text NOT NULL,
  nodename text NOT NULL DEFAULT 'localhost',
  nodeport integer NOT NULL DEFAULT 5432,
  database text NOT NULL DEFAULT current_database(),
  username text NOT NULL DEFAULT current_user,
  active boolean NOT NULL DEFAULT true,
  jobname text,
  UNIQUE (jobname, username)
);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint
LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command)
  ON CONFLICT (jobname, username) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command, active = true
  RETURNING jobid
$$;
CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM cron.job WHERE jobname = job_name AND username = current_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'could not find valid entry for job ''%''', job_name; END IF;
  RETURN true;
END $$;

-- pg_net: the argument order and defaults of net.http_post. Each call is kept in net.calls.
CREATE SCHEMA net;
CREATE TABLE net.calls (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
                              headers jsonb DEFAULT '{"Content-Type": "application/json"}'::jsonb,
                              timeout_milliseconds integer DEFAULT 5000) RETURNS bigint
LANGUAGE sql AS $$
  INSERT INTO net.calls (url, body, params, headers, timeout_milliseconds) VALUES (url, body, params, headers, timeout_milliseconds)
  RETURNING id
$$;

-- pgmq: only what the recovered email migration calls while it is applied.
CREATE SCHEMA pgmq;
CREATE TABLE pgmq.queues (queue_name text PRIMARY KEY);
CREATE TABLE pgmq.messages (msg_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, queue_name text NOT NULL, read_ct integer NOT NULL DEFAULT 0, message jsonb);
CREATE FUNCTION pgmq.create(queue_name text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO pgmq.queues VALUES (queue_name) ON CONFLICT DO NOTHING $$;
CREATE FUNCTION pgmq.send(queue_name text, msg jsonb) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO pgmq.messages (queue_name, message) VALUES (queue_name, msg) RETURNING msg_id $$;
CREATE FUNCTION pgmq.read(queue_name text, vt integer, qty integer) RETURNS TABLE (msg_id bigint, read_ct integer, message jsonb) LANGUAGE sql AS $$
  SELECT m.msg_id, m.read_ct, m.message FROM pgmq.messages m WHERE m.queue_name = read.queue_name ORDER BY m.msg_id LIMIT qty $$;
CREATE FUNCTION pgmq.delete(queue_name text, msg_id bigint) RETURNS boolean LANGUAGE sql AS $$
  WITH d AS (DELETE FROM pgmq.messages m WHERE m.queue_name = delete.queue_name AND m.msg_id = delete.msg_id RETURNING 1) SELECT EXISTS (SELECT 1 FROM d) $$;

-- So that "CREATE EXTENSION IF NOT EXISTS pg_cron" and the pg_extension checks in the migrations see
-- the four extensions as installed.
SET allow_system_table_mods = on;
INSERT INTO pg_extension (oid, extname, extowner, extnamespace, extrelocatable, extversion)
SELECT v.oid, v.name, 'postgres'::regrole, v.ns::regnamespace, false, v.ver
  FROM (VALUES (9000001, 'pg_cron', 'cron', '1.6.4'), (9000002, 'pg_net', 'net', '0.19.5'),
               (9000003, 'supabase_vault', 'vault', '0.3.1'), (9000004, 'pgmq', 'pgmq', '1.5.1')) AS v(oid, name, ns, ver)
 WHERE NOT EXISTS (SELECT 1 FROM pg_extension e WHERE e.extname = v.name);
RESET allow_system_table_mods;
