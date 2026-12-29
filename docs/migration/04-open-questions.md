# Open questions for the owner

Each: why it matters -> default recommendation if no answer. Numbering matches decisions D1-D9 in 00-README.md where applicable.

## A. Access and credentials (blocking P1/P3)

1. **Target DB passwords + session-pooler hosts** for szfgcqhgkvxlcpmdohhj and jvtnztadnrvqcjwezyub (D1). Needed for psql/pg_restore and `supabase link`; the MCP execute_sql cannot stream a multi-MB data file. Default: owner resets the DB password in Dashboard -> Database -> Settings and shares via password manager.
2. **Target service-role keys** (both) and **S3 access keys** (Creators, for rclone of 2.4 GiB). Default: service-role key for SokoSauti (small), S3 keys for Creators.
3. **Does the Lovable UI expose the source service-role key or S3 keys** for pezdneoqfuszivmyyewb (D9)? Needed for the 3 private SokoSauti buckets (107 objects, ~84 MB). Default: assume no; owner zip-downloads `email-assets`, `soko-ai-attachments`, `studio-media` from More -> Storage.
4. **Every Lovable Cloud secret value** (names in 01-inventory.md) (D2). Nothing in the repos holds them. Default: owner copies all into a password manager before P2.7.
5. **Cloudflare account id, API token, Workers Paid confirmation**, and whether any Worker/Pages project already exists (none referenced). Default: assume none; create fresh.

## B. Migration history and schema policy (D3)

6. **Squashed baseline + `migration repair` (recommended) vs reconstructed replay?** Replay cannot work from the repos as-is (X4). Default: baseline.
7. **Retire the hand-applied drizzle convention** after cutover and fold future work into `supabase/migrations`? `drizzle/schema.ts` is blank in both repos, so drizzle-kit is only a runner. Default: retire; keep `drizzle/` as archive; `drizzle.__drizzle_migrations` seeded for history.
8. **Pending files:** SokoSauti drizzle 0043 (analytics-sync cron, needs direct ClickHouse), 0044, 0045 (sms-status-poll cron); Creators 0020 (`posts.location`, flag off). Apply during the move? Default: no; apply after cutover as supabase migrations if wanted.
9. **SokoSauti unrecorded files**: keep `20260523000001`/`20260523000002` as applied; apply `202609081442_fix_influencer_rates_payout_exposure` for real (it is NOT in effect: anon/authenticated still hold grants on `mpesa_pochi_*`/`payout_method`)? Default: mark the first two applied; apply the payout-exposure fix on the target in P1 as a deliberate security change.
10. **Deduplicate the duplicate influencer-assets UPDATE/DELETE storage policies** on the target? Default: yes, keep one of each.

## C. Auth (D4)

11. **Google OAuth client(s)** owned by Sauti Lab Creations; one client with both Supabase callback URIs or one per app? Default: one per app (separate consent branding).
12. **Apple Sign-in** (SokoSauti, 4 users): owner's Apple Developer Team ID, Services ID, Key ID, .p8; accept that the 4 subs will not match and the private-relay user needs manual re-link? Can Lovable's Apple team transfer users (UNVERIFIED)? Default: proceed with re-link plan; ask Lovable support about transfer in parallel.
13. **Microsoft** stays off (type exists, no button)? Default: off.
14. **Is Supabase Auth captcha (Turnstile) ON in Lovable Cloud**, and what are JWT expiry/refresh settings? Default: enable Turnstile with `TURNSTILE_SECRET_KEY`, add hostnames; JWT 3600 s.
15. **MCP OAuth 2.1 server** (SokoSauti): re-enable on target with consent URL `/.lovable/oauth/consent` (or rename route) and ask Claude-connector users to reconnect? Default: yes, keep path for now.
16. **Carry over `OAUTH_ENCRYPTION_KEY`** (phone-OTP pepper) and keep `verify-phone-otp` for the 1 phone user? Default: carry the key; drop the function unless phone sign-in is still wanted.
17. **Drop or copy `auth.one_time_tokens`** (9 / 14)? Default: drop; users resend.

## D. Email (D5)

18. **Resend account access** and DNS control; which sender domains: `notify.sokosauti.com` + `notify.creators.sokosauti.com` (both currently delegated to lovable.cloud) or consolidate on sokosauti.com? Default: keep both subdomains, re-verify in Resend, accept a short outage at P4.8.
19. **Custom SMTP + dashboard templates vs Send-Email hook** reusing the React templates? Default: SMTP first (least code), hook as P5 improvement.
20. **Resend webhook** for bounces/complaints on both apps (`RESEND_WEBHOOK_SECRET`)? Default: yes.

## E. AI, analytics, backups (D6/D8, SokoSauti)

21. **Keep the ClickHouse FDW backup** now that Supabase has daily backups/PITR? If kept: ClickHouse PG password, port (5432 live vs 6432 in file), allowlist for us-east-2 egress. Default: drop job 203, server, `backup` schema and `backup_config` (PII to a third-party region; plaintext password).
22. **Keep the ClickHouse analytics warehouse** (needs direct host/user/password; analytics-sync cron never went live)? Default: keep code but leave 0043 unapplied until direct creds exist.
23. **Image-generation provider** for `studio/render.ts` and the AI rate-card remap; Anthropic/Cerebras keys for text. Default: Anthropic for text/vision; owner picks an image provider; add rate-card version.
24. **Gmail broadcaster** (`send-gmail-broadcast`, needs own Google OAuth/service creds): keep or retire? Default: retire.
25. **Job 3 rotate-creator-spotlight-monthly**: drop, or rebuild as an app route with a non-Lovable AI provider? It cannot succeed today. Default: drop; revisit.
26. **`handle-optout`**: is any OpenSMS/other webhook pointing at `.../functions/v1/handle-optout`? Default: redeploy it on the target and re-point the provider if yes; otherwise drop.
27. **pgmq**: install on targets? Default: no (dead on both).

## F. Cutover (D7)

28. **Window**: both domains together, Creators first, outside 02:15-02:20 UTC; how long can Lovable projects stay live in parallel (rollback) — recommend >= 2 weeks? Default: Saturday early morning EAT, 2-week parallel run.
29. **Fresh export inside the freeze** (24 h cooldown from 08:42Z/08:58Z today) vs LV-MCP delta copy? Default: fresh export if the window is > 24 h after the last one; otherwise delta.
30. **User communication text** for forced re-login (all users), Apple users (4), unconfirmed users (6 / 11). Default: in-app banner + one email via Resend post-cutover.
31. **Rotate the shared cross-app secrets** at cutover or reuse? Default: reuse `DIRECTORY_WEBHOOK_SECRET`, `CREATORS_SYNC_SECRET`, `PAYSTACK_RELAY_SECRET`; rotate `AUTOMATION_DISPATCHER_API_KEY`, `BOOKING_CRON_SECRET`, `storage_cleanup_secret`.
32. **Why has the Paystack relay 401'd since 2026-10-06** and were Creators Premium webhooks handled manually? Default: treat as misconfigured secret/URL; fix at P4.6 and send a Paystack test event.
33. **Where should brand/email assets live**: new `brand-public` bucket (keep code structure) or sokosauti.com static? Default: bucket, URL derived from `SUPABASE_URL`.
34. **`ad_posters` 2 signed-URL rows**: regenerate signed URLs or convert to base64 like the rest of the column? Default: regenerate signed URLs.
35. **Realtime**: add `inbox_conversations`, `inbox_messages`, `customers`, `customer_churn` to the SokoSauti publication (client already subscribes)? Default: no change at cutover.
36. **Creators Supabase plan**: Pro+ for 500 MB uploads and Image Transformations? Default: assume Pro; verify before P3.5.
37. **Legacy edge functions** `marketplace-collab-relay`, `sync-creator-listing` still deployed on Lovable? Default: do not redeploy; delete at P5.5.
38. **Preserve `supabase_migrations.schema_migrations` rows from live?** Default: no; repaired history from filenames (S13).
