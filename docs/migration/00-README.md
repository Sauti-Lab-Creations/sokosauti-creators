# Lovable Cloud -> own Supabase + Cloudflare: executive summary

Scope: two TanStack Start apps owned by Sauti Lab Creations.

| | SokoSauti (sokosauti.com) | SokoSauti Creators (creators.sokosauti.com) |
|---|---|---|
| Repo | /home/user/sokosauti | /home/user/sokosauti-creators |
| Lovable Cloud DB ref | pezdneoqfuszivmyyewb | lanfsjmctawijrumhjyo |
| Target Supabase | szfgcqhgkvxlcpmdohhj (us-east-2, PG 17, structure only since 7 Nov 2026) | jvtnztadnrvqcjwezyub (us-west-2, PG 17, structure only since 7 Nov 2026) |
| Public tables / users / storage (export of 6 Nov 2026) | 107 tables + 3 views; 216 users (88 pw); 5 buckets, 112 objects, ~84 MB | 44 tables + 1 view; 109 users (61 pw); 4 buckets, 236 objects, 2.42 GiB |
| pg_cron / vault / FDW (old databases) | 18 jobs; 1 secret; postgres_fdw -> ClickHouse Cloud | 4 jobs; 1 secret; no FDW |

## Status on 30 Dec 2026

Updated on 31 Dec 2026, after the second round of work. The rest of this page was written on 6 Nov 2026 and is kept as the record of what was found then; notes dated 30 Dec say where it no longer holds.

**In one sentence:** the code for the move is written and tested on a branch of each repository, the two new databases hold structure only, and nothing is live.

### What is built

All of it is on the branch `ccr-3d5cc335-y59a8t` of each repository. Nothing is merged to main, deployed, or applied to a database.

- Hosting: each app builds as a Cloudflare Worker. `.github/workflows/deploy.yml` deploys on the button and on a push to `migration/supabase-cloudflare` or `ccr-28044681-y73grh`; a deploy needs the owner's go-ahead.
- Sign-in with Google through Supabase itself; all email through Resend; no Lovable package for either.
- SokoSauti AI: every call goes to a configurable OpenAI-compatible gateway (`AI_GATEWAY_URL`, `AI_GATEWAY_API_KEY`, optional `AI_GATEWAY_ID`). Lead search uses Firecrawl only.
- SokoSauti analytics warehouse: ClickHouse reached directly, optional (`CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`). The Gmail broadcaster is retired.
- SokoSauti MCP: answers only on the app's own hosts; the package no longer reports to Lovable.
- Media that Lovable served: a script in each repository downloads the files into `public/__l5e`; SokoSauti serves the demo video with byte ranges through `/ranged`.
- Edge functions: three stay (`automation-dispatcher`, `execute-automation`, `handle-optout`); 26 are deleted.
- Scheduled jobs: one script per database (`docs/migration/scripts/cron-sokosauti.sql`, 16 jobs; `cron-creators.sql` in the Creators repository, 4 jobs).
- Database changes after the baseline: one file for SokoSauti and two for Creators in `supabase/migrations` (runbook P1.5a, P1.5b).
- The copy of rows and stored files: a job on GitHub that is started by hand (`.github/workflows/migrate-data.yml` in the SokoSauti repository, guide 06-data-copy.md).
- The owner's list: 07-owner-checklist.md.

### What is tested, and how

- The merged state of round one, on 30 Dec 2026. SokoSauti: type check clean, 259 test files and 4,097 tests passed (5 skipped), build and Worker dry run passed (12,387 KiB, gzip 2,922 KiB). Creators: type check clean, 175 test files and 2,780 tests passed (1 skipped), build and dry run passed (6,278 KiB, gzip 1,395 KiB). A secret scan of both branches found nothing.
- Round two: each worker ran the type check and the test files of what it changed. The whole suite on the merged state of round two is the coordinator's run and is not recorded on this page.
- On a local PostgreSQL 16, with stand-ins for the platform: the baseline of each app builds; the role checks migration (`scripts/verify-role-claims/run.sh`, 40 cases); the SokoSauti cron script (`scripts/verify-cron-sokosauti/run.sh`); the Creators baseline, its two later files and its cron script (`scripts/verify-baseline/run.sh` in the Creators repository); the whole copy for both apps with made-up rows (`bash docs/migration/scripts/rehearse-copy.sh both`).

### What is not tested

- Nothing of this work ran against the real services: no SQL of it on a hosted project, no run of the copy job on GitHub, no deploy, no edge function deploy.
- No call to a real AI gateway. Pictures, image edits and voice notes are expected to fail on a Cloudflare gateway as the code is written (runbook P2.8a).
- No call to a real ClickHouse service. No MCP sign-in against the new project.
- The real export: it is written by a version 18 tool from a version 17 server; the rehearsal used a version 16 server.
- The media download: the old sites cannot be reached from the machine the code was written on, so `public/__l5e` is not in the repositories yet.
- The old databases: both are paused, so no script was compared with their live scheduled jobs.

### What is blocked, and on whom

| Blocked | On whom |
|---|---|
| The region of the new databases: keep, or make both again in Europe before any data is copied | owner (decision) |
| Supabase Pro plan. The Free plan cannot hold the Creators media and has no backups | owner |
| Confirming Cloudflare Workers as the host; Workers Paid before the cutover | owner |
| A fresh export: the old databases are paused and must be resumed first. The old projects must not be deleted until the move is checked | owner |
| Every secret value (07-owner-checklist.md, section 3) | owner |
| The three database files after the baseline, the cron scripts, the edge functions, the deploys, the merge to main | assistant, after the owner's go-ahead for each kind of change |
| The media download | assistant, once the site hosts can be reached; otherwise the owner supplies the files |
| The day automatic messages may start; the cutover date; the user notice | owner |

## What we found on 6 Nov 2026 (verified then, unless marked)

This section is history. Read it with the status above.

1. **"Cloudflare is already working" is DNS only.** The sokosauti.com zone is on Cloudflare nameservers, but `sokosauti.com` and `creators.sokosauti.com` are unproxied A records to 185.158.133.1 (PTR lovable-app-cd-1-4.p.l5e.io); the `server: cloudflare` / `x-deployment-id: psr2.*` headers come from Lovable's own edge. Nothing is deployed in the owner's Cloudflare account; neither repo has wrangler config, `@cloudflare/*` deps or a deploy workflow. This is a re-platform, not a DNS flip. (30 Dec 2026: both repositories now have `wrangler.jsonc` and a deploy workflow.)
2. **The repos cannot reproduce the live schemas by migration replay.** Both DBs are the product of three streams: `supabase/migrations` (199 / 62 files, with 87 / 49 filename timestamps 1-5 s off the live history), a Lovable-managed "email infrastructure" migration that exists only in the live history (SokoSauti version 20260425034458; Creators 20260626194528), and hand-applied `drizzle/migrations` (46 files / 43 applied; 26 / 25 applied) that create 32 of 107 and 21 of 44 tables plus almost every cron job and bucket. Plain `supabase db push` would yield an app-breaking partial schema.
3. **A full pg_dump of each live DB already exists.** Lovable's "Export project data" (taken today 08:41Z / 08:58Z) is a pg_dump CUSTOM archive including auth.users with bcrypt hashes, auth.identities, storage.objects rows, drizzle and supabase_migrations history. Both are downloaded to `/home/user/exports/{sokosauti,creators}/*.backup` and restored locally (PG 17, port 5433) with counts matching live except 2 SokoSauti rows that changed after the export. This is the source of truth for schema and data. Lovable exposes no DB connection string and (UNVERIFIED) no service-role key; exports are limited to one per 24 h. (30 Dec 2026: those downloaded files went with the machine they were on. A fresh export is needed, and both old databases are paused.)
4. **Every Lovable runtime dependency is a hard break:** Google/Apple sign-in goes through `@lovable.dev/cloud-auth-js` -> `/~oauth/initiate`, a path served only by Lovable hosting (126 of 216 SokoSauti users and 52 of 109 Creators users are OAuth-only with no password); all auth and transactional email goes through `@lovable.dev/email-js` with `LOVABLE_API_KEY`, and the sender subdomains `notify.sokosauti.com` / `notify.creators.sokosauti.com` are NS-delegated to lovable.cloud; SokoSauti AI features use `ai.gateway.lovable.dev` (10 server files, incl. image generation with no direct replacement); ClickHouse, Gmail and Google Places go via `connector-gateway.lovable.dev`; 18 media files are served from Lovable's R2 (`/__l5e/assets-v1/*`).
5. **Production is already partly broken:** every retained pg_net response on SokoSauti (26 in the last ~6 h) is HTTP 401 from the `https://sokosauti.com/api/public/*` cron routes (storage-cleanup, ad-tick, ai alerts), and the Paystack relay SokoSauti -> Creators has returned 401 on both attempts since 2026-10-06. Cron job 3 (rotate-creator-spotlight) sends an anon key where the function demands service-role and exists in no repo file.
6. **The two apps are coupled only over HTTPS on the public domains** with three shared HMAC secrets (`DIRECTORY_WEBHOOK_SECRET`, `CREATORS_SYNC_SECRET`==`SOKOSAUTI_SYNC_SECRET`, `PAYSTACK_RELAY_SECRET`) and by stable auth.users UUIDs stored cross-app (19 `influencers.external_id`, 2 `brand_identities.sokosauti_brand_user_id`). No cross-DB links, no cron calls the other app.

## Strategy (as it stands on 30 Dec 2026)

- **Schema:** not a replay of the old migration files. One baseline migration per app, built from the Lovable export and stripped of Lovable-only roles, cron jobs, vault rows, platform triggers and FDW credentials. It is applied on both targets (7 Nov 2026), and the history holds one row per file up to the baseline. Later changes are files in `supabase/migrations` that follow the baseline. There are three so far, none applied yet: SokoSauti `20261231000000_role_checks_read_request_claims.sql`; Creators `20261230000000_creator_yearly_launch_promo.sql` and `20261231000000_brand_handle_guard_reads_request_claims.sql`. The hand-applied drizzle files are history (owner decision D3 is still open).
- **Data:** the copy job of 06-data-copy.md. It loads the rows of the export in one piece of work with the database's automatic actions off, users first with the same ids and password hashes, and then copies the stored files through the storage service. Sessions are not copied: every user signs in once more. The rows of `public.backup_config` are not copied.
- **Hosting:** each app is a Cloudflare Worker (TanStack Start with the nitro `cloudflare-module` preset, `nodejs_compat`), first on a staging address against the new Supabase project, with every secret of `.dev.vars.example`, before DNS is touched. The public domains stay, so provider webhooks, cron addresses and the calls between the two apps survive. Workers Paid before the cutover.
- **Cutover:** both apps in one window, Creators first, then SokoSauti. A fresh Lovable export inside a write freeze. Vault secrets, edge functions and scheduled jobs are made on the targets last, by script. DNS moves to the Worker custom domains. The Lovable projects stay untouched for two weeks or more as the way back.

## Effort (estimate of 6 Nov 2026, not measured)

P0 owner inputs 1-2 days elapsed; P1 schema 2-3 days; P2 code: SokoSauti 2-3 weeks (OAuth, email, AI gateway, ClickHouse direct client, image provider, MCP issuer, Workers build), Creators ~1 week; P3 dry-run copy 2-3 days; P4 one 4-8 h window; P5 two weeks of watch. Roughly 5-7 engineering weeks total, dominated by SokoSauti P2. (30 Dec 2026: the P2 code is written. What remains is the owner's inputs, the trial copy, the staging tests and the cutover.)

## Biggest risks

On 30 Dec 2026 the biggest are, in order: the Free plan (X16), the region decision (X17), that nothing has met the real services yet (X18), AI pictures and voice on the new gateway (S3), the media files that are not downloaded yet (S9, C15), automatic messages starting on cutover (S21), and that every user signs in again (X10). 03-risk-register.md has each. The list of 6 Nov 2026 follows; items 1 and 2 are done in code since.

1. Social login dead the moment the app leaves Lovable (critical, both apps). Apple `sub` values for 4 SokoSauti users are Lovable-team-scoped and will not match.
2. Auth + transactional email dead (critical, both apps) until Resend/SMTP and the sender subdomains are moved off lovable.cloud.
3. Partial schema if anyone runs `supabase db push` from the repos (critical, both apps).
4. Data drift between export and cutover with a 24 h export cooldown and 18 writing cron jobs (critical, SokoSauti).
5. Auth UUIDs must be copied byte-for-byte or storage paths, RLS and the cross-app identity link break (critical).
6. Secret values live only in Lovable Cloud; a single mismatch of a shared secret silently degrades features (already happening: dispatcher key 401s, relay 401s).

## Decisions / inputs the owner must give before any write (ordered)

This is the list of 6 Nov 2026. Its state today is in 04-open-questions.md, and the owner's working list is 07-owner-checklist.md. In short: D3, D5, D7 are open; D4 is decided (Google only); D6 is decided (one AI gateway with Unified Billing; ClickHouse optional; no Places key); D8 is settled by the plan defaults (Gmail broadcaster retired, job 3 dropped, `verify-phone-otp` dropped, `handle-optout` kept, MCP kept, no pgmq, FDW backup dropped) and waits for the owner's confirmation; D9 is settled (zips); D1 and D2 now mean the secrets of 07-owner-checklist.md, section 3.

1. **D1 Credentials for targets:** DB passwords (session-pooler URLs, set as the cloud environment variables `SUPABASE_SOKOSAUTI_DB_URL` / `SUPABASE_CREATORS_DB_URL`, which `scripts/apply-baseline.sh` reads) and service-role keys for szfgcqhgkvxlcpmdohhj and jvtnztadnrvqcjwezyub; Cloudflare account id + API token (Workers, Routes, DNS) + Workers Paid confirmation.
2. **D2 Every Lovable Cloud secret value** (names in 01-inventory.md) copied into a password manager, plus the three cross-app shared secrets and `AUTOMATION_DISPATCHER_API_KEY`; decision to rotate `BOOKING_CRON_SECRET` (leaked in cron.job) and the dispatcher key.
3. **D3 Migration-history policy:** squashed baseline + repair (recommended) and retire drizzle hand-apply; what to do with pending drizzle 0043-0045 (SokoSauti) / 0020 (Creators) and the 3 unrecorded SokoSauti files.
4. **D4 OAuth clients (decided 2026-11-06: Google only; Apple off until the owner pays for an Apple Developer account, which affects 4 SokoSauti users who sign in by email/Google instead):** owner-owned Google OAuth client (both apps) and Apple Sign-in service id/key/team (SokoSauti), redirect `https://<ref>.supabase.co/auth/v1/callback`; confirm Microsoft stays off; accept Apple re-link handling for 4 users.
5. **D5 Email:** Resend account + DNS control to un-delegate `notify.sokosauti.com` / `notify.creators.sokosauti.com` from lovable.cloud; custom SMTP vs Send-Email hook (recommend SMTP first, hook later).
6. **D6 AI/analytics providers (SokoSauti):** Anthropic/Cerebras keys for text, a chosen image-generation provider for `studio/render.ts`, direct ClickHouse Cloud host/user/password (or drop the FDW backup and analytics warehouse).
7. **D7 Cutover window** (both domains together, outside 02:15-02:20 UTC), user communication for the forced re-login, and length of the parallel-run/rollback period.
8. **D8 Keep/drop list:** job 3 rotate-creator-spotlight, Gmail broadcaster, MCP server (`@lovable.dev/mcp-js`), `handle-optout` / `verify-phone-otp` edge functions, pgmq, FDW ClickHouse backup.
9. **D9 Source of SokoSauti private storage objects:** Lovable service-role key if it exists, else manual zip download of email-assets / soko-ai-attachments / studio-media from the Lovable Storage UI.

Files: 01-inventory.md (what exists), 02-runbook.md (the steps), 03-risk-register.md, 04-open-questions.md, 05-cloudflare-ai-compute.md (AI and compute on Cloudflare), 06-data-copy.md (the copy of rows and files), 07-owner-checklist.md (the owner's list), and the folder `scripts`. The scripts for the copy and for the SokoSauti jobs are in the SokoSauti repository; `cron-creators.sql` is in the Creators repository; `apply-baseline.sh`, `build-baseline.sh` and `fetch-public.sh` are in both.
