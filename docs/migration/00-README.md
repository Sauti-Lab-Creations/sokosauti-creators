# Lovable Cloud -> own Supabase + Cloudflare: executive summary

Scope: two TanStack Start apps owned by Sauti Lab Creations.

| | SokoSauti (sokosauti.com) | SokoSauti Creators (creators.sokosauti.com) |
|---|---|---|
| Repo | /home/user/sokosauti | /home/user/sokosauti-creators |
| Lovable Cloud DB ref | pezdneoqfuszivmyyewb | lanfsjmctawijrumhjyo |
| Target Supabase | szfgcqhgkvxlcpmdohhj (us-east-2, PG 17.11, empty) | jvtnztadnrvqcjwezyub (us-west-2, PG 17.11, empty) |
| Public tables / users / storage | 107 tables + 3 views; 216 users (88 pw); 5 buckets, 112 objects, ~84 MB | 44 tables + 1 view; 109 users (61 pw); 4 buckets, 236 objects, 2.42 GiB |
| pg_cron / vault / FDW | 18 jobs; 1 secret; postgres_fdw -> ClickHouse Cloud | 4 jobs; 1 secret; no FDW |

## What we found (verified unless marked)

1. **"Cloudflare is already working" is DNS only.** The sokosauti.com zone is on Cloudflare nameservers, but `sokosauti.com` and `creators.sokosauti.com` are unproxied A records to 185.158.133.1 (PTR lovable-app-cd-1-4.p.l5e.io); the `server: cloudflare` / `x-deployment-id: psr2.*` headers come from Lovable's own edge. Nothing is deployed in the owner's Cloudflare account; neither repo has wrangler config, `@cloudflare/*` deps or a deploy workflow. This is a re-platform, not a DNS flip.
2. **The repos cannot reproduce the live schemas by migration replay.** Both DBs are the product of three streams: `supabase/migrations` (199 / 62 files, with 87 / 49 filename timestamps 1-5 s off the live history), a Lovable-managed "email infrastructure" migration that exists only in the live history (SokoSauti version 20260425034458; Creators 20260626194528), and hand-applied `drizzle/migrations` (46 files / 43 applied; 26 / 25 applied) that create 32 of 107 and 21 of 44 tables plus almost every cron job and bucket. Plain `supabase db push` would yield an app-breaking partial schema.
3. **A full pg_dump of each live DB already exists.** Lovable's "Export project data" (taken today 08:41Z / 08:58Z) is a pg_dump CUSTOM archive including auth.users with bcrypt hashes, auth.identities, storage.objects rows, drizzle and supabase_migrations history. Both are downloaded to `/home/user/exports/{sokosauti,creators}/*.backup` and restored locally (PG 17, port 5433) with counts matching live except 2 SokoSauti rows that changed after the export. This is the source of truth for schema and data. Lovable exposes no DB connection string and (UNVERIFIED) no service-role key; exports are limited to one per 24 h.
4. **Every Lovable runtime dependency is a hard break:** Google/Apple sign-in goes through `@lovable.dev/cloud-auth-js` -> `/~oauth/initiate`, a path served only by Lovable hosting (126 of 216 SokoSauti users and 52 of 109 Creators users are OAuth-only with no password); all auth and transactional email goes through `@lovable.dev/email-js` with `LOVABLE_API_KEY`, and the sender subdomains `notify.sokosauti.com` / `notify.creators.sokosauti.com` are NS-delegated to lovable.cloud; SokoSauti AI features use `ai.gateway.lovable.dev` (10 server files, incl. image generation with no direct replacement); ClickHouse, Gmail and Google Places go via `connector-gateway.lovable.dev`; 18 media files are served from Lovable's R2 (`/__l5e/assets-v1/*`).
5. **Production is already partly broken:** every retained pg_net response on SokoSauti (26 in the last ~6 h) is HTTP 401 from the `https://sokosauti.com/api/public/*` cron routes (storage-cleanup, ad-tick, ai alerts), and the Paystack relay SokoSauti -> Creators has returned 401 on both attempts since 2026-10-06. Cron job 3 (rotate-creator-spotlight) sends an anon key where the function demands service-role and exists in no repo file.
6. **The two apps are coupled only over HTTPS on the public domains** with three shared HMAC secrets (`DIRECTORY_WEBHOOK_SECRET`, `CREATORS_SYNC_SECRET`==`SOKOSAUTI_SYNC_SECRET`, `PAYSTACK_RELAY_SECRET`) and by stable auth.users UUIDs stored cross-app (19 `influencers.external_id`, 2 `brand_identities.sokosauti_brand_user_id`). No cross-DB links, no cron calls the other app.

## Recommended strategy

- **Schema:** do not replay migration files. Build one baseline migration per app from the Lovable export (`pg_restore --schema-only`, schemas public + drizzle + backup), stripped of Lovable-only roles (`sandbox_exec`, `supabase_privileged_role`), cron jobs, vault rows, platform triggers and FDW credentials; apply with `supabase db push`, then `supabase migration repair --status applied` for every historical filename so the GitHub integration is consistent. Re-seed `drizzle.__drizzle_migrations` and retire the hand-applied drizzle convention afterwards (owner decision D3).
- **Data:** `pg_restore --data-only` from the export to plain SQL with a filtered TOC list, loaded via `psql --single-transaction` with `SET session_replication_role = replica` (disables the `on_auth_user_created` and notification triggers that would otherwise duplicate rows). auth.users/identities first (same UUIDs, hashes verbatim), public next, storage.objects last after files are uploaded. Sessions are not copied: every user logs in once more.
- **Hosting:** stand each app up as a Cloudflare Worker (TanStack Start + nitro `cloudflare_module` preset, which the Lovable wrapper already uses; `nodejs_compat`; Workers Paid) on a staging hostname against the new Supabase project, with all ~36 (SokoSauti) / ~17 (Creators) secrets, before touching DNS. Keep the public domains unchanged so provider webhooks, cron URLs and cross-app calls survive.
- **Cutover:** both apps in one window, Creators first then SokoSauti; a fresh Lovable export inside a write freeze (or a `query_database` delta copy if the 24 h export cooldown blocks it); cron, vault, FDW recreated on the targets last; DNS A records flipped to the Worker custom domains; Lovable project kept live for instant rollback (revert the A record) for >= 2 weeks.

## Effort (estimate, not measured)

P0 owner inputs 1-2 days elapsed; P1 schema 2-3 days; P2 code: SokoSauti 2-3 weeks (OAuth, email, AI gateway, ClickHouse direct client, image provider, MCP issuer, Workers build), Creators ~1 week; P3 dry-run copy 2-3 days; P4 one 4-8 h window; P5 two weeks of watch. Roughly 5-7 engineering weeks total, dominated by SokoSauti P2.

## Biggest risks

1. Social login dead the moment the app leaves Lovable (critical, both apps). Apple `sub` values for 4 SokoSauti users are Lovable-team-scoped and will not match.
2. Auth + transactional email dead (critical, both apps) until Resend/SMTP and the sender subdomains are moved off lovable.cloud.
3. Partial schema if anyone runs `supabase db push` from the repos (critical, both apps).
4. Data drift between export and cutover with a 24 h export cooldown and 18 writing cron jobs (critical, SokoSauti).
5. Auth UUIDs must be copied byte-for-byte or storage paths, RLS and the cross-app identity link break (critical).
6. Secret values live only in Lovable Cloud; a single mismatch of a shared secret silently degrades features (already happening: dispatcher key 401s, relay 401s).

## Decisions / inputs the owner must give before any write (ordered)

1. **D1 Credentials for targets:** DB passwords (session-pooler URLs, set as the cloud environment variables `SUPABASE_SOKOSAUTI_DB_URL` / `SUPABASE_CREATORS_DB_URL`, which `scripts/apply-baseline.sh` reads) and service-role keys for szfgcqhgkvxlcpmdohhj and jvtnztadnrvqcjwezyub; Cloudflare account id + API token (Workers, Routes, DNS) + Workers Paid confirmation.
2. **D2 Every Lovable Cloud secret value** (names in 01-inventory.md) copied into a password manager, plus the three cross-app shared secrets and `AUTOMATION_DISPATCHER_API_KEY`; decision to rotate `BOOKING_CRON_SECRET` (leaked in cron.job) and the dispatcher key.
3. **D3 Migration-history policy:** squashed baseline + repair (recommended) and retire drizzle hand-apply; what to do with pending drizzle 0043-0045 (SokoSauti) / 0020 (Creators) and the 3 unrecorded SokoSauti files.
4. **D4 OAuth clients (decided 2026-11-06: Google only; Apple off until the owner pays for an Apple Developer account, which affects 4 SokoSauti users who sign in by email/Google instead):** owner-owned Google OAuth client (both apps) and Apple Sign-in service id/key/team (SokoSauti), redirect `https://<ref>.supabase.co/auth/v1/callback`; confirm Microsoft stays off; accept Apple re-link handling for 4 users.
5. **D5 Email:** Resend account + DNS control to un-delegate `notify.sokosauti.com` / `notify.creators.sokosauti.com` from lovable.cloud; custom SMTP vs Send-Email hook (recommend SMTP first, hook later).
6. **D6 AI/analytics providers (SokoSauti):** Anthropic/Cerebras keys for text, a chosen image-generation provider for `studio/render.ts`, direct ClickHouse Cloud host/user/password (or drop the FDW backup and analytics warehouse).
7. **D7 Cutover window** (both domains together, outside 02:15-02:20 UTC), user communication for the forced re-login, and length of the parallel-run/rollback period.
8. **D8 Keep/drop list:** job 3 rotate-creator-spotlight, Gmail broadcaster, MCP server (`@lovable.dev/mcp-js`), `handle-optout` / `verify-phone-otp` edge functions, pgmq, FDW ClickHouse backup.
9. **D9 Source of SokoSauti private storage objects:** Lovable service-role key if it exists, else manual zip download of email-assets / soko-ai-attachments / studio-media from the Lovable Storage UI.

Files: 01-inventory.md, 02-runbook.md, 03-risk-register.md, 04-open-questions.md.
