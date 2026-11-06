# Consolidated inventory

Evidence shorthand: `SQL` = SELECT on the live Lovable DB via mcp__Lovable__query_database; `tgt` = mcp__Supabase__execute_sql / list_extensions on the target; `file:line` = repo on disk. UNVERIFIED items are marked.

## Shared facts

- Export archives (pg_dump CUSTOM, zstd, pg_dump 18.6 from PG 17.6): `/home/user/exports/sokosauti/sokosauti_261106.backup` (76.8 MB, 08:41:22Z), `/home/user/exports/creators/creators_261106.backup` (4.3 MB, 08:58:33Z); TOCs in `*/toc.txt`; filtered list `/home/user/exports/sokosauti/restore-local.list`; local restores `sokosauti_src`, `creators_src` on PG 17 port 5433. Also stored in each DB's bucket `database_export_06_11_26` (do not migrate that bucket).
- Both targets: PG 17.11, 0 tables, 0 users, 0 buckets, 0 storage policies; installed plpgsql, pg_stat_statements, uuid-ossp, pgcrypto (schema `extensions`, `gen_random_bytes` present), supabase_vault; available but not installed pg_cron 1.6.4, pg_net 0.20.4, pgmq 1.5.1, postgres_fdw 1.1 (tgt).
- DNS (DoH): NS curt/zariyah.ns.cloudflare.com; A sokosauti.com = A creators.sokosauti.com = 185.158.133.1 (Lovable ingress, unproxied); www 302 -> apex; MX sokosauti.com -> inbound-smtp.eu-west-1.amazonaws.com (AWS SES, keep); `notify.sokosauti.com` NS -> ns3/ns4.lovable.cloud; `notify.creators.sokosauti.com` NS -> ns5/ns6.lovable.cloud (Mailgun EU MX); `_dmarc.creators.sokosauti.com` p=none.
- Lovable DB role used by MCP: `postgres` (non-superuser, bypassrls). Lovable-only roles present: `sandbox_exec` (login, grants on ~130 tables incl. auth.users SELECT), `supabase_privileged_role` (Creators). Neither exists on targets.

---

## APP 1: SokoSauti (pezdneoqfuszivmyyewb -> szfgcqhgkvxlcpmdohhj)

### Schema
- 107 public tables (brief said 110 = incl. 3 views `ad_library`, `public_landing_pages`, `influencers_public`), 7 enums, 220 functions, 91 public triggers + `auth.users.on_auth_user_created -> public.handle_new_user`, 260 public policies, 11 storage.objects policies, 3 identity sequences (`ad_licence_acceptances_id_seq`=14, `soko_ai_upload_log_id_seq`=4, `storage_cleanup_queue_id_seq`=2) (SQL).
- Generated columns: `customers.name_key`, `sms_sender_ids.value_key` (SQL) — never insert explicitly.
- Schemas: public, drizzle (`__drizzle_migrations`, 43 rows), backup (4 foreign tables), supabase_migrations (197 rows, min 20251127112844, max 20261007044538).
- Migration streams: `supabase/migrations` 199 files (110 exact version matches, 87 off by 1-5 s; bodies byte-identical to live for all 196 matched); live-only version **20260425034458 "Email infrastructure"** (pgmq queues + `email_send_log`, `email_send_state`, `suppressed_emails`, `email_unsubscribe_tokens`) has no file — `20260624080543_*.sql` (ALTER email_send_log) depends on it; 3 unrecorded files `20260523000001_dead_letter_queue.sql`, `20260523000002_referrals_rls_fix.sql`, `202609081442_fix_influencer_rates_payout_exposure.sql` (the last is NOT in effect live: anon/authenticated still hold column grants on `mpesa_pochi_*`); `drizzle/migrations` 0000-0045 (0000-0042 applied = rows 1-43 by sha256; 0043_analytics_sync, 0044_customer_reach_counts, 0045_sms_status_poll pending), `drizzle/ad-licence/v1.sql,v2.sql` hand-applied; `drizzle.config.ts` url = `LOVABLE_DB_MIGRATION_URL`, `drizzle/schema.ts` blank. 32 tables exist only via drizzle (staff_brand_usernames, ad_*, soko_ai_*, studio_*, backup_config, ai_*, customer_contact_points, paystack_plans, ...). `AGENTS.md:152,211` documents hand-apply with psql.
- `sandbox_exec` grants: `drizzle/migrations/0005_postgres_backup_pipeline.sql:13`, `0026_soko_ai_conversations.sql` (3).
- Extensions live: pg_cron 1.6.4, pg_net 0.19.5, pgmq 1.5.1 (0 queues; wrapper functions `enqueue_email` etc. no longer exist in pg_proc — readers disagree, see 03), postgres_fdw 1.1 **in schema public**, supabase_vault 0.3.1, pgcrypto, uuid-ossp, pg_stat_statements.
- Realtime publication: `influencer_bookings`, `influencer_deliverables`, `collab_escrows`, `collab_escrow_events` (SQL). Client also subscribes to unpublished `inbox_conversations`, `inbox_messages`, `customers`, `customer_churn` (`src/components/inbox/useInboxConversations.ts:219,233`, `src/pages/dashboard/Churn.tsx:217,230`).
- FDW: server `clickhouse_pg_backup` host `sokosauti-3b279624.pgvv3596py9t3jmqt92he26phw.c0.ap-southeast-1.aws.pg.clickhouse.cloud` port 5432 live (file `drizzle/0005:4` says 6432), user mapping postgres, foreign tables `backup.profiles/subscriptions/collab_escrows/backup_runs` -> remote schema `sokosauti_backup`; password stored plaintext in `public.backup_config` key `clickhouse_pg_password`; rebuilt by `public.setup_backup_mapping()` (`drizzle/0005:16-32`); `run_postgres_backup()` body `drizzle/0028:344-392`; last run 2026-11-06 02:17 ok (216/198/10 rows).

### Auth
- auth.users 216 (88 bcrypt `$2a$`, 6 unconfirmed, 1 phone, 0 SSO/MFA/banned); auth.identities 221 (google 126, email 90, apple 4, phone 1; 5 users multi-identity); sessions 238, refresh_tokens 850 (drop); one_time_tokens 9; oauth_clients 7 (1 Lovable MCP connector, 6 Claude) + consents 5 (not copyable) (SQL). 28 FKs reference auth.users; `confirmed_at` is GENERATED.
- Trigger `on_auth_user_created` -> `handle_new_user` (`supabase/migrations/20251127112845:251-270`, redefined `20260927172110:14`) inserts profiles + brand_handles.
- OAuth broker: `src/integrations/lovable/index.ts:14-35`, `src/components/auth/useOAuth.ts:33`, `OAuthButtons.tsx` (google, apple). No Google/Apple client ids in repo.
- Auth email: live path `src/routes/lovable/email/auth/webhook.ts:20-32` (`@lovable.dev/email-js`, `LOVABLE_API_KEY`, `LOVABLE_SEND_URL`, from `noreply@notify.sokosauti.com`); edge `supabase/functions/auth-email-hook` is dead code (rpc `enqueue_email` absent). Templates `src/lib/email-templates/*`. Resend already used directly: `src/lib/server/shared/resend.ts` (`RESEND_API_KEY`, gateway fallback), `RESEND_WEBHOOK_SECRET` in `src/routes/api/public/resend-webhook.ts`.
- Turnstile site key `0x4AAAAAAFo90ELa41aICnrL` hardcoded `src/components/auth/TurnstileWidget.tsx:5`; server `src/lib/server/shared/turnstile.ts` (`TURNSTILE_SECRET_KEY`), hostname allowlist incl. `*.lovable.app` at `:36-38`. Supabase Auth captcha likely ON (UNVERIFIED).
- MCP OAuth 2.1: `src/lib/mcp/index.ts` issuer `https://<VITE_SUPABASE_PROJECT_ID>.supabase.co/auth/v1`; consent route `src/routes/[.]lovable.oauth.consent.tsx`; live `/.well-known/oauth-protected-resource` advertises pezdneoqfuszivmyyewb.
- Redirects in code: signUp `${origin}/` (`src/lib/auth.tsx:127`), reset `${origin}/reset-password`, OAuth `${origin}/dashboard?returnTo=`; implicit flow (`ResetPassword.tsx:59`).

### Storage
- Buckets (SQL): `influencer-assets` private 0 obj; `brand-public` PUBLIC 5 obj 624,304 B; `email-assets` private 87 obj 64,880,782 B (max 7.57 MB; names with spaces/&/()); `soko-ai-attachments` private 6 obj 243,883 B, limit 15,728,640, 12 mime types; `studio-media` private 14 obj 18,750,924 B, limit 104,857,600, mimes jpeg/png/webp/mp4/webm; `database_export_06_11_26` (exclude). Only influencer-assets (`20260223083941:158`) and email-assets (`20260425111757:1`) are created in migrations.
- Paths keyed by auth user uuid (`<uid>/inbox/...`, `posters/<uid>/...`); owner column NULL on all 112; 11 policies use `storage.foldername(name)[1] = auth.uid()`; duplicate influencer-assets UPDATE/DELETE policies live.
- Persisted old-host URLs: `ad_posters.image_url` ids `c3487818-0fa8-4724-a8b5-1a3f9dcbf999`, `2cd2d8f0-2f1d-4988-86ac-cd4f7d1e2fa8` (signed, exp ~2036); `inbox_messages.attachments` id `b5512f2e-263b-4dee-b4a7-b2424da9d32b`. Hardcoded logo URL in 15 code files: `src/lib/server/email-templates/_brand.ts:23`, `welcome.tsx:21`, `dashboard-tour.tsx:23`, `src/routes/api/fn/send-gmail-broadcast.ts:33,63`, `supabase/functions/send-gmail-broadcast/index.ts:27`, `supabase/functions/_shared/email-templates/{recovery:64,signup:71,email-change:69,reauthentication:51,magic-link:62,invite:66}.tsx`, `_shared/transactional-email-templates/{welcome:22,dashboard-tour:24,_brand:22}`.
- Cleanup: `public.storage_cleanup_queue` (2 pending), cron `storage-cleanup`, route `src/routes/api/public/storage-cleanup.ts:21,41`; `sweep_studio_media()` via cron.
- Downloaded so far: `/home/user/exports/storage/sokosauti/brand-public` 5 files only (email-assets, soko-ai-attachments, studio-media not yet; D9).

### pg_cron (18, all active, owner postgres) (SQL)
| id | name | schedule | class |
|---|---|---|---|
| 3 | rotate-creator-spotlight-monthly | 5 0 1 * * | old edge fn URL + hardcoded anon JWT; in no repo file; cannot succeed (fn needs service-role Bearer, `supabase/functions/rotate-creator-spotlight/index.ts:142-144`) |
| 4 | sokosauti-churn-risk-scoring | 0 23 * * * | SQL `calculate_churn_risk(NULL)` |
| 9 / 10 | sokosauti-churn/inactive-automation-fire | 30 6 / 0 7 | `https://pezdneoqfuszivmyyewb.supabase.co/functions/v1/automation-dispatcher`, header x-dispatcher-key from vault (`drizzle/0022:9-36`) |
| 183 | reconcile-subscriptions-nightly | 15 1 * * * | SQL (`20260829140902:160`) |
| 203 | nightly-postgres-backup | 17 2 * * * | SQL -> FDW `run_postgres_backup()` (`drizzle/0005:95`) |
| 204-207 | settle-subscription-periods, release-stale-ai-reservations, sweep-stale-sms-messages, release-stale-email-reservations | */15, */5 | SQL (`drizzle/0006:281, 0007:315, 0008:724, 0009:297`) |
| 208 / 209 | ai-refund-alert / ai-budget-alert | */10, */15 | `https://sokosauti.com/api/public/*` + vault key (`drizzle/0010:269`, `0011:575`) — **currently 401** |
| 210 | grant-monthly-plan-credits | 7,22,37,52 * | SQL (`drizzle/0013:354`) |
| 211 / 215 | purge-brand-auth-attempts / purge-security-audit-log | 17 3 / 37 3 | SQL (`drizzle/0020:91`, `0028:400`) |
| 214 | storage-cleanup | 11,26,41,56 * | `https://sokosauti.com/api/public/storage-cleanup` + vault key (`drizzle/0026:454`) — **401** |
| 216 | ad-tick | 3-58/5 * | `https://sokosauti.com/api/public/ad-tick` timeout 60 s (`drizzle/0031:1160`) — **401** |
| 217 | studio-media-sweep | 47 * | SQL (`drizzle/0041:403`) |
Not live: `analytics-sync` (`drizzle/0043:266`), `sms-status-poll` (`drizzle/0045:200`). `cron.job_run_details` 1.18 M rows / 4.5 GB — never copy.

### Vault / secrets
- Vault: `automation_dispatcher_api_key` (created 2026-06-24; read by `public.verify_dispatcher_key` and 7 cron commands). Must equal app env `AUTOMATION_DISPATCHER_API_KEY` (`src/routes/api/public/ad-tick.ts:21-25`).
- Runtime secret names (values only in Lovable Cloud): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY, SUPABASE_PUBLISHABLE_KEY, AUTOMATION_DISPATCHER_API_KEY, PAYSTACK_SECRET_KEY, PAYSTACK_ENABLED_CURRENCIES, PAYSTACK_RELAY_SECRET, RESEND_API_KEY, RESEND_WEBHOOK_SECRET, OPENSMS_API_KEY, SMS_DELIVERY_SECRET, TURNSTILE_SECRET_KEY, DIRECTORY_WEBHOOK_SECRET, CREATORS_SYNC_SECRET, CREATORS_SYNC_URL, CREATORS_APP_WEBHOOK_URL, CREATORS_RELAY_URL, ANTHROPIC_API_KEY (+ANTHROPIC_MODEL, ANTHROPIC_WORKSPACE_ID opt), CEREBRAS_API_KEY, FIRECRAWL_API_KEY, ELEVENLABS_API_KEY, HIGGSFIELD_API_KEY, HIGGSFIELD_API_SECRET, GOOGLE_MAPS_API_KEY, GOOGLE_MAIL_API_KEY, OAUTH_ENCRYPTION_KEY (peppers phone OTP hashes — must carry over), OPTOUT_WEBHOOK_SECRET, LOGIN_THROTTLE_KEY (opt), EMAIL_OWN_MESSAGE_ID, SUPABASE_AUTH_FORWARD_CLIENT_IP, NODE_ENV. Retire: LOVABLE_API_KEY (32 refs), LOVABLE_SEND_URL, LOVABLE_DB_MIGRATION_URL, CLICKHOUSE_API_KEY (gateway form). New: CLICKHOUSE_URL/USER/PASSWORD, image-provider key, SEND_EMAIL_HOOK_SECRET (if hook).
- Build vars: VITE_SUPABASE_URL, VITE_SUPABASE_PROJECT_ID, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_PAYMENTS_CLIENT_TOKEN, VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_BROWSER_KEY, VITE_LOVABLE_CONNECTOR_GOOGLE_MAPS_TRACKING_ID. `vite.config.ts` PUBLIC_BACKEND_DEFAULTS hardcodes pezdneoqfuszivmyyewb + anon JWT; `supabase/config.toml:1` project_id.

### Edge functions (31 dirs; target has 0)
- Keep/redeploy: `automation-dispatcher` (verify_jwt=false), `execute-automation` (RESEND_API_KEY, OPENSMS_API_KEY, SMS_DELIVERY_SECRET; hardcodes `https://sokosauti.com` callback `index.ts:42`), `rotate-creator-spotlight` (uses Lovable AI gateway `_shared/lovable-ai.ts:1`; D8).
- Decide: `handle-optout` (OPTOUT_WEBHOOK_SECRET; external STOP webhook target, provider config UNVERIFIED), `verify-phone-otp` (OAUTH_ENCRYPTION_KEY; phone sign-up retired).
- Drop (superseded by `src/routes/api/fn/<name>.ts` per `src/lib/invokeEdge.ts:9-28` MIGRATED set, stubs, backfills, Lovable-only): ad-strategy-engine, ai-generate, analyze-product-image, extract-brand, generate-brand, scrape-leads, paystack-init-transaction, paystack-manage, send-founder-broadcast (calls nonexistent `send-transactional-email`, `index.ts:147`), send-gmail-broadcast, send-message-sent, send-sms, send-phone-otp, verify-consent, submit-demo-booking, auth-email-hook, preview-transactional-email, higgsfield-test, refresh-trial-credits (no index.ts), backfill-* (6). `config.toml` also lists 4 nonexistent `channel-*` functions.

### External webhooks / integrations
- Inbound to app (URLs unchanged if domain kept): Paystack -> `/api/public/paystack-webhook` (HMAC-SHA512 PAYSTACK_SECRET_KEY); Resend -> `/api/public/resend-webhook` (Svix); OpenSMS -> `/api/public/opensms-delivery`; Creators -> `/api/public/creators/{ads,brand-auth,collab-relay,directory-listing,messages,payout}`; Lovable email -> `/lovable/email/{events,auth/webhook,auth/preview,transactional/preview}` (dies).
- Outbound: `CREATORS_APP_WEBHOOK_URL` (= creators `/api/public/directory-collab`, `creatorPush.ts:105,175`), `CREATORS_SYNC_URL` default `https://creators.sokosauti.com` (`creatorsSync.ts:50,125`), `CREATORS_RELAY_URL` (= creators `/api/public/webhooks/paystack-relay`; `paystack_relay_log` 2 rows both `non_2xx_status_401`).
- Lovable gateways: `src/lib/server/shared/lovable-ai.ts` (callers ai-generate.ts:173, ad-strategy-engine, analyze-product-image, extract-brand, predict-churn, scrape-leads, mcp/aiTools.ts:37, studio/brief.ts:283, studio/edit.ts:65, studio/render.ts:133 images); `connector-gateway.lovable.dev` in `clickhouse.server.ts:17,55-67`, `send-gmail-broadcast.ts:28`, `scrape-leads.ts:597`, `resend.ts:13`. `inference.ts` already prefers ANTHROPIC_API_KEY then CEREBRAS_API_KEY.
- Lovable-hosted media: 18 `src/assets/*.asset.json` (`/__l5e/assets-v1/...`), importers `VideoDialog.tsx`, `TrustedBy.tsx`, `MaskedAssetIcons.tsx`, `email-templates/free-plan-claude-update.tsx`.

### @lovable.dev dependencies (package.json)
`@lovable.dev/cloud-auth-js ^1.1.1` (OAuth broker), `@lovable.dev/email-js 0.4.0`, `@lovable.dev/webhooks-js 0.0.3`, `@lovable.dev/mcp-js ^0.28.0` (MCP server + vite plugin), `@lovable.dev/vite-tanstack-config 2.26.5` (build wrapper: tanstackStart, viteReact, tailwind, tsConfigPaths, nitro cloudflare target; `vite.config.ts:1-6`); `src/lib/lovable-error-reporting.ts` (browser no-op off Lovable). `.wrangler/deploy/config.json -> dist/server/wrangler.json`; `src/server.ts` already `export default { fetch(request, env, ctx) }`; `src/lib/server/shared/keepAlive.ts` uses nitro `request.waitUntil`. Node APIs: `analyticsMappers.ts:11`, `resend-webhook.ts:2`, `paystack-transfer-approval.ts:2` (node:crypto/Buffer) — `nodejs_compat`.

---

## APP 2: SokoSauti Creators (lanfsjmctawijrumhjyo -> jvtnztadnrvqcjwezyub)

### Schema
- 44 public tables, 1 view `beta50_audit_log` (reads auth.users), 1 enum `app_role`, 69 functions, 29 public triggers + `auth.users.on_auth_user_created`, 53 public + 15 storage + 2 realtime.messages policies, 44 FKs, 117 indexes, no public sequences (SQL). `drizzle.__drizzle_migrations` 25 rows; `supabase_migrations.schema_migrations` 63 rows (62 repo files; 13 exact version matches, 49 off by 1-3 s; bodies md5-identical).
- Live-only migration **20260626194528 `email_infra`** (10,601 B: pgmq ext + 4 queues, tables `email_send_log`, `email_send_state`, `suppressed_emails`, `email_unsubscribe_tokens`, functions enqueue_email/read_email_batch/delete_email/move_to_dlq); `scripts/verify-0021/sql/01_email.sql:1` confirms. Whether those functions still exist live is disputed (03-risk-register); pgmq.meta has 0 rows.
- Drizzle applied order: 0000-0019, 0021, 0023, 0026, 0025, 0027; **0020_posts_location NOT applied** (`LOCATION_ENABLED=false`, `src/components/create/flags.ts`); 0022/0024 do not exist. 21 tables only in drizzle (account_suspensions, booking_invite_emails, brand_ad_copies, brand_identities, content_reports, cron_runs, directory_sync_log, payment_fulfillments, payout_email_sync, paystack_events, paystack_plans, post_bookings, premium_subscription_secrets, premium_subscriptions, sign_in_attempts, storage_cleanup_queue, sync_request_log, video_normalization_holds, ...). `scripts/verify-0027/run.sh` replays all three tracks locally in production order.
- Extensions live: pg_cron 1.6.4, pg_net 0.20.3, pgmq 1.5.1, supabase_vault, pgcrypto, uuid-ossp, pg_stat_statements. No FDW, no backup schema, no database webhooks.
- Realtime: `posts, likes, comments, subscriptions, follows, notifications, messages, collab_escrow_state` (8); `conversations`/`conversation_participants` deliberately excluded (`drizzle/0027:227-231`). REPLICA IDENTITY FULL on collab_escrow_state.
- Data migration with old host: `supabase/migrations/20260714034107_*.sql:1` UPDATE profiles.avatar_url.

### Auth
- auth.users 109 (61 bcrypt, 11 unconfirmed, 0 phone/SSO/MFA); identities 114 (google 57, email 57; 52 Google-only, 3 email-no-password, 2 `brand-<sha256>@brand.sokosauti.com` shadow users); sessions 149, refresh_tokens 405 (drop); one_time_tokens 14 (SQL). Source/target auth schema both at 20260831180000, identical columns.
- Trigger `on_auth_user_created -> handle_new_user` (`supabase/migrations/20260606044417_*.sql:128`) inserts profiles with derived handle.
- OAuth broker: `src/integrations/lovable/index.ts`, only caller `src/components/auth/AuthPage.tsx:190` (google only). Email/password sign-in server-side `src/lib/brand-auth.functions.ts:109-123`; brand path POSTs to `https://sokosauti.com/api/public/creators/brand-auth` then `admin.createUser` + `generateLink magiclink` (`:143-153,197,275`). Reset `src/routes/reset-password.tsx:63-70` implicit flow.
- Auth email: `src/routes/lovable/email/auth/webhook.ts:1-90` (from `noreply@creators.sokosauti.com`, sender `notify.creators.sokosauti.com`); `src/routes/lovable/email/events.ts`; transactional `src/lib/email/enqueue.server.ts:25-27` prefers Resend (`RESEND_API_KEY`) else Lovable sender; templates `src/lib/email-templates/*`.
- Android TWA (`src/lib/appMode.ts:6-19`) uses normal browser redirects.

### Storage
- Buckets (SQL): `creator-media` PUBLIC, no limits, 236 obj 2,594,736,836 B, max 166,705,787 B (jpeg 132, mp4 57, quicktime 33, png 9, webp 2, octet-stream 2, dng 1) — created in NO migration; `safety-evidence` (`drizzle/0018:43`), `brand-ads` 500 MB (`0023:95`), `normalize-staging` 500 MB video/mp4 (`0027:294`) all empty; `database_export_06_11_26` exclude.
- 17 storage.objects policies: `supabase/migrations/20260606044525:2-5`, `20260606052830:3-6` (drops public read; bucket flag serves reads), `20260617003056:93-110` (avatars), `drizzle/0019` (suspended_*), `0021` (booked_media_*), `0027:383-386` (normalize_staging_*); depend on `is_suspended`, `is_booked_media`, `normalize_staging_path_ok`.
- Persisted old-host URLs (62): `profiles.avatar_url` 26, `profiles.cover_url` 24, `stories.media_url` 8, `posts.cover_url` 2 / `media_url` 1 / `trailer_url` 1 (signed with tokens). `src/lib/sign-media.server.ts:17-20` passes absolute URLs through; `src/lib/media/thumb.ts:11-13` uses `/render/image/` (paid feature, plan UNVERIFIED).
- Already downloaded: `/home/user/exports/storage/creators/creator-media` 236 files (2.5 GB) — public bucket, no source credential needed.

### pg_cron (4, all active, 0 failed runs; 108/108 pg_net responses 200) (SQL)
| id | name | schedule | class |
|---|---|---|---|
| 146 | booking-invite-emails | */5 | `https://creators.sokosauti.com/api/public/cron/booking-invites`, **hardcoded 64-hex bearer** (= `BOOKING_CRON_SECRET`, `src/routes/api/public/cron/booking-invites.ts:46`); repo `drizzle/0006:17-30` has no header |
| 177 | settle-premium-periods | */15 | SQL (`drizzle/0010:819-833`) |
| 182 | storage-cleanup | */10 | `https://creators.sokosauti.com/api/public/storage-cleanup`, bearer from vault `storage_cleanup_secret` (`drizzle/0016:632-669`; validated in-DB by `storage_cleanup_token_valid`) |
| 184 | purge-sign-in-attempts | 23 3 * * * | SQL (`drizzle/0027:412-423`) |
`cron.job_run_details` 137 k rows / 211 MB — never copy.

### Vault / secrets
- Vault: `storage_cleanup_secret` only (regenerate on target; no app env needed).
- Runtime secret names: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, PAYSTACK_SECRET_KEY, PAYSTACK_PUBLIC_KEY, PAYSTACK_RELAY_SECRET, PAYSTACK_ENABLED_CURRENCIES, DIRECTORY_WEBHOOK_SECRET, SOKOSAUTI_SYNC_SECRET (fallback CREATORS_SYNC_SECRET), SOKOSAUTI_SYNC_URL (opt), BOOKING_CRON_SECRET (rotate), LOGIN_THROTTLE_KEY (opt), NODE_ENV. Retire LOVABLE_API_KEY, LOVABLE_SEND_URL, LOVABLE_DB_MIGRATION_URL. Build: VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_SUPABASE_PROJECT_ID. `.env` (committed) and `supabase/config.toml:1` point at lanfsjmctawijrumhjyo with publishable key `sb_publishable_fM55s2jcbp0D1rO4_evmZQ_9uXmTQPF`.

### Edge functions
None (no `supabase/functions`, no `functions.invoke` in src).

### External webhooks / integrations
- Inbound: SokoSauti -> `/api/public/directory-collab`, `/api/public/sokosauti/{ads,messages}`, `/api/public/webhooks/paystack-relay`; Paystack direct `/api/public/webhooks/paystack` (unused today); Lovable email hooks `/lovable/email/*` (die); cron routes above.
- Outbound: `https://sokosauti.com/api/public/creators/*` (`SOKOSAUTI_SYNC_URL`), `https://api.paystack.co`, `https://api.resend.com`.
- Sync logs to copy as-is: `directory_sync_log` 105, `sync_request_log` 0, `brand_identities` 2 (SokoSauti side: `creator_sync_log` 109, `paystack_relay_log` 2, `influencers.external_id` 19).

### @lovable.dev dependencies
`@lovable.dev/cloud-auth-js 1.1.2`, `@lovable.dev/email-js 0.4.0`, `@lovable.dev/webhooks-js 0.0.3` (transitive only), `@lovable.dev/vite-tanstack-config 2.26.5` (`vite.config.ts:1-8,16-20`; nitro cloudflare target). `src/server.ts:41-55` Workers-shaped fetch; `src/lib/config.server.ts:6-8` already per-request env; Node APIs only `postViews.functions.ts:3`, `cron/booking-invites.ts:53`, `config.server.ts:1`. `src/lib/lovable-error-reporting.ts`, `src/integrations/supabase/previewAuthStorage.ts` harmless. Lovable hosts in `billing.functions.ts:48`, `account.functions.ts:18`, `routes/lovable/email/auth/preview.ts:29`.
