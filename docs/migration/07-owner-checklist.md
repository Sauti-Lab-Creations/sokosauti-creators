# The owner's checklist

This page is for the owner. It lists, in order, what you decide and what you do for the move of SokoSauti and SokoSauti Creators off Lovable. The same page is in both repositories.

How to read it:

- **you** means only you can do it. It needs your account, your card or your decision.
- **assistant, after your go-ahead** means the assistant does the work, but only after you say yes to that kind of change.
- Each item says what to do, why, where, and how you can tell it is done.
- The step numbers in brackets (for example P4.9) point at 02-runbook.md, which has the detail for whoever helps.

**The rule for secrets.** A secret is a password or a key. Never paste one into a chat, an email, an issue or a file. Each item below says where the value is typed. This page names secrets. It never shows a value.

State on 30 Dec 2026: the code for the move is written and tested on a branch of each repository (`ccr-3d5cc335-y59a8t`). Nothing is live. Nothing is merged, deployed or applied to a database. Both new databases are empty of data. Both old databases are paused.

---

## 1. Decisions needed now

### 1.1 Where the new databases live (you)

- **Decide:** keep the two new Supabase projects where they are (SokoSauti in the east of the United States, Creators in the west), or make both again in a European region.
- **Why:** Supabase has no region in Africa, and a project's region cannot be changed later. Europe is closer to Kenya. The recommendation is Europe, and to decide before any data is copied.
- **Where:** tell the assistant. If the answer is Europe, the two projects are made anew in the Supabase dashboard.
- **Done when:** you said "keep" or "make again in Europe". Nothing is created without your word.
- If the projects are made again, their ids change. The assistant then changes them in these places (after your go-ahead): SokoSauti `supabase/config.toml`, `.github/workflows/deploy.yml`, `scripts/public-backend-defaults.ts`, `vitest.config.mjs`, `.lovable/mcp/manifest.json`, `tests/publicBackendDefaults.test.ts`, `drizzle/migrations/0022_automation_daytime_schedule.sql`, the copy and cron scripts in `docs/migration/scripts`, `scripts/verify-cron-sokosauti`; Creators `supabase/config.toml`, `.github/workflows/deploy.yml`, `.env`; and this guide. The publishable key that goes with each id changes in the same files. The structure of both databases is then loaded again (runbook P1), and the Google sign-in address of P0.4 changes too.

### 1.2 The Supabase plan (you)

- **Decide and do:** move the Supabase organization from the Free plan to the Pro plan, before the data copy.
- **Why:** Free blocks the move. Creators holds about 2.4 GB of media against a limit of 1 GB. Its largest file is 166 MB against an upload limit of 50 MB. Free has no backups, and a Free project pauses after a week without use.
- **Where:** Supabase dashboard, your organization, Billing.
- **Cost:** estimated on 30 Dec 2026 at about US$35 a month for both projects. The price page of Supabase decides.
- **Done when:** the Billing page shows Pro, and the Storage settings of each project let you raise the upload limit (see 4.3).

### 1.3 The host (you)

- **Decide:** confirm that both apps run on Cloudflare Workers, on your own Cloudflare account.
- **Why:** all the code was moved for that host. Today Cloudflare only holds the DNS of sokosauti.com. The sites themselves are still served by Lovable.
- **Also:** the Workers Paid plan is needed before the cutover. On the free plan the SokoSauti app sits just under the size limit, and its home page is too slow for the free limit.
- **Where:** tell the assistant. The plan is changed in the Cloudflare dashboard, Workers, Plans.
- **Done when:** you confirmed, and before cutover day the Cloudflare dashboard shows Workers Paid.

### 1.4 When automatic messages may start (you)

- **Decide:** from which day SokoSauti may send its automatic SMS and emails to customers at risk of leaving and to inactive customers.
- **Why:** on the old platform a key check very likely blocked these messages for months. The move fixes the check. The messages then go out every morning (06:30 and 07:00 UTC). They use SMS credits and the daily email allowance, and some customers may get a message they did not expect.
- **Where:** tell the assistant. The jobs can be held back until your chosen day (P4.9).
- **Done when:** you named a day, or said "from cutover day".

### 1.5 AI pictures and voice notes (you, after the staging test)

- **Know:** text features are expected to work on the new AI gateway. Pictures in Creative Ads, image edits and voice notes are **not confirmed** to work there. They must be tested on the staging site before go-live (P2.8a).
- **Decide, only if the test fails:** pay for new code that speaks the gateway's own format, or point the app at another AI gateway that accepts the calls as they are.
- **Done when:** the staging test is done and you chose, if a choice was needed.

### 1.6 Smaller decisions (you)

Each has a default. If you say nothing, the default is used.

| Decision                                                                                                                                                                         | Default                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Keep the analytics warehouse on ClickHouse? It is optional. Without it the Analytics page reads live numbers.                                                                    | Leave it off at cutover. Add it later.                                  |
| Change the password of the old nightly backup at ClickHouse? It sat in plain text in the old database and it is inside every export file.                                        | Yes, change it, or delete that database user if the backup is not kept. |
| The nightly backup of the database to ClickHouse.                                                                                                                                | Dropped. Supabase Pro has its own daily backups.                        |
| The four Creators announcement scripts (emails to all creators). They sent through Lovable and are switched off.                                                                 | Leave them off. Port them only when the next announcement is due.       |
| Sentences on the Terms, Privacy and Delete account pages and on the home page that name Lovable or Gmail (question 45 in 04-open-questions.md has each sentence and a proposal). | No change until you decide.                                             |
| Telling people who connected an AI assistant to SokoSauti (MCP) that they must connect again after the move.                                                                     | One line in the user notice.                                            |
| The phone app in the folder `expo`. Its Google sign-in still goes through Lovable and will stop working when the Lovable project is closed.                                      | Not part of this move. Decide before the Lovable project is closed.     |

### 1.7 The date (you)

- **Decide:** the day and hour of the cutover, and the text of the notice to users.
- **Why:** both apps move in one window. Every user has to sign in once more after it. Passwords and Google sign-in keep working.
- **Recommended:** an early Saturday morning, Nairobi time, and not between 02:15 and 02:20 UTC.
- **Done when:** the date is set and the notice is written.

---

## 2. Accounts and plans

| #    | What                                                                         | Why                                                                  | Where                                                                              | Done when                                                                                                                                                                                                                           | Who                            |
| ---- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 2.1  | Supabase Pro plan                                                            | see 1.2                                                              | Supabase, organization, Billing                                                    | Billing shows Pro                                                                                                                                                                                                                   | you                            |
| 2.2  | Cloudflare Workers Paid                                                      | see 1.3                                                              | Cloudflare, Workers, Plans                                                         | the plan page shows Paid                                                                                                                                                                                                            | you                            |
| 2.3  | A Cloudflare AI Gateway with Unified Billing switched on, and credits loaded | all AI features of SokoSauti go through it                           | Cloudflare, AI, AI Gateway                                                         | the gateway exists, billing is on, the balance is above zero                                                                                                                                                                        | you                            |
| 2.4  | A Cloudflare API token that may use the AI Gateway                           | the app signs in to the gateway with it (`AI_GATEWAY_API_KEY`)       | Cloudflare, My Profile, API Tokens                                                 | the token is saved as a Worker secret (3.1)                                                                                                                                                                                         | you                            |
| 2.5  | A Cloudflare API token that may deploy Workers, and the account id           | the deploy job on GitHub uses them                                   | Cloudflare, My Profile, API Tokens; the account id is on the Workers overview page | both are saved as GitHub secrets (3.5). Set for SokoSauti in November. Check Creators                                                                                                                                               | you                            |
| 2.6  | A Resend account with the sender domains added                               | all emails of both apps go through Resend                            | Resend, Domains                                                                    | both domains are listed. They show "verified" only after the DNS step on cutover day                                                                                                                                                | you                            |
| 2.7  | Resend as the mail server of Supabase sign-in emails, on both projects       | confirmation and password emails come from Supabase itself           | Supabase, each project, Authentication, the SMTP settings                          | a test sign-up on staging gets its email                                                                                                                                                                                            | you                            |
| 2.8  | Google sign-in on both new projects                                          | done on 6 Nov 2026                                                   | Supabase, each project, Authentication, sign-in providers                          | Google shows as enabled                                                                                                                                                                                                             | you (done; check after 1.1)    |
| 2.9  | CAPTCHA protection stays **off** on both projects                            | with it on, nobody can sign in, sign up or reset a password          | Supabase, each project, Authentication, the attack protection page                 | the CAPTCHA switch is off                                                                                                                                                                                                           | you                            |
| 2.10 | SokoSauti only: the sign-in server for AI assistants (MCP)                   | people connect an AI assistant to their SokoSauti account through it | Supabase, project SokoSauti, Authentication, OAuth Server                          | the server is on, the authorization path is `/.lovable/oauth/consent`, dynamic client registration is on, the Site URL is `https://sokosauti.com`, and the project signs tokens with an asymmetric key (not only the legacy secret) | you, with the assistant's help |
| 2.11 | Keep both Lovable projects. Do not delete them                               | they are the only way back, and the only source of the data          | Lovable                                                                            | nothing to do until section 6                                                                                                                                                                                                       | you                            |

---

## 3. Secrets to collect

Collect the values in a password manager first. Then type each where its table says. The lists were built from the code: `.dev.vars.example` of each repository, what the server code reads, the three edge functions, the two cron scripts and the workflow files.

"Copy from Lovable Cloud" means: the value is in the secrets page of the old Lovable project. If it cannot be read there any more, make a new one at the provider.

### 3.1 Worker secrets of SokoSauti

Where they are typed: Cloudflare dashboard, Workers, the Worker `sokosauti`, Settings, Variables and Secrets, as type "Secret". Or with `wrangler secret put <NAME>` by whoever helps. Done when every needed name is listed on that page.

| Name                                                             | Where the value comes from                                                                                                     | Note                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `SUPABASE_URL`                                                   | Supabase, project SokoSauti, Project Settings, API. It is the project address                                                  | not secret, but set it here                                                       |
| `SUPABASE_PUBLISHABLE_KEY`                                       | same page, API Keys, the publishable key                                                                                       |                                                                                   |
| `SUPABASE_ANON_KEY`                                              | same page, the older `anon` key                                                                                                | optional when the publishable key is set                                          |
| `SUPABASE_SERVICE_ROLE_KEY`                                      | same page, a secret key                                                                                                        | full access to the database. Handle with care                                     |
| `AUTOMATION_DISPATCHER_API_KEY`                                  | make a new long random value                                                                                                   | **same value** as the vault secret `automation_dispatcher_api_key` (3.4)          |
| `PAYSTACK_SECRET_KEY`                                            | Paystack dashboard, Settings, API Keys and Webhooks                                                                            | the live secret key                                                               |
| `PAYSTACK_ENABLED_CURRENCIES`                                    | copy from Lovable Cloud                                                                                                        | not secret. A list such as the currencies your Paystack account accepts. Optional |
| `PAYSTACK_RELAY_SECRET`                                          | copy from Lovable Cloud, or make a new random value                                                                            | **same value** in Creators (3.2)                                                  |
| `RESEND_API_KEY`                                                 | Resend dashboard, API Keys                                                                                                     | **same value** as the edge function secret (3.3)                                  |
| `RESEND_WEBHOOK_SECRET`                                          | Resend dashboard, Webhooks, the signing secret of the webhook that points at sokosauti.com                                     | Creators has its own (3.2)                                                        |
| `OPENSMS_API_KEY`                                                | OpenSMS dashboard (opensms.io), API keys                                                                                       | **same value** as the edge function secret (3.3)                                  |
| `SMS_DELIVERY_SECRET`                                            | copy from Lovable Cloud, or make a new random value                                                                            | **same value** as the edge function secret (3.3)                                  |
| `TURNSTILE_SECRET_KEY`                                           | Cloudflare dashboard, Turnstile, the widget, its secret key                                                                    | typed here only. Never into Supabase (2.9)                                        |
| `DIRECTORY_WEBHOOK_SECRET`                                       | copy from Lovable Cloud, or make a new random value                                                                            | **same value** in Creators (3.2)                                                  |
| `CREATORS_SYNC_SECRET`                                           | copy from Lovable Cloud, or make a new random value                                                                            | **same value** as `SOKOSAUTI_SYNC_SECRET` in Creators (3.2)                       |
| `CREATORS_SYNC_URL`                                              | `https://creators.sokosauti.com`                                                                                               | not secret. An address                                                            |
| `CREATORS_APP_WEBHOOK_URL`                                       | `https://creators.sokosauti.com/api/public/directory-collab`                                                                   | not secret. An address                                                            |
| `CREATORS_RELAY_URL`                                             | `https://creators.sokosauti.com/api/public/webhooks/paystack-relay`                                                            | not secret. An address                                                            |
| `AI_GATEWAY_URL`                                                 | Cloudflare, AI Gateway. The address has your account id in it. `docs/ai-gateway.md` in the SokoSauti repository shows its form |                                                                                   |
| `AI_GATEWAY_API_KEY`                                             | the Cloudflare API token of 2.4                                                                                                |                                                                                   |
| `AI_GATEWAY_ID`                                                  | the name you gave the gateway                                                                                                  | optional                                                                          |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ANTHROPIC_WORKSPACE_ID` | Anthropic console                                                                                                              | optional. Without them text goes through the AI gateway                           |
| `CEREBRAS_API_KEY`                                               | Cerebras dashboard                                                                                                             | optional                                                                          |
| `FIRECRAWL_API_KEY`                                              | Firecrawl dashboard, API keys                                                                                                  | needed for lead search                                                            |
| `ELEVENLABS_API_KEY`                                             | ElevenLabs dashboard, API keys                                                                                                 | needed for the voice features that use it                                         |
| `HIGGSFIELD_API_KEY`, `HIGGSFIELD_API_SECRET`                    | Higgsfield dashboard, API keys                                                                                                 | needed for video in Creative Ads                                                  |
| `LOGIN_THROTTLE_KEY`                                             | make a new long random value                                                                                                   | optional                                                                          |
| `EMAIL_OWN_MESSAGE_ID`                                           | copy from Lovable Cloud                                                                                                        | not secret. A switch                                                              |
| `SUPABASE_AUTH_FORWARD_CLIENT_IP`                                | copy from Lovable Cloud                                                                                                        | not secret. A switch                                                              |
| `NODE_ENV`                                                       | the word `production`                                                                                                          | not secret                                                                        |
| `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`       | ClickHouse Cloud console                                                                                                       | optional. Set all three or none (1.6)                                             |

### 3.2 Worker secrets of Creators

Where they are typed: Cloudflare dashboard, Workers, the Worker `sokosauti-creators`, Settings, Variables and Secrets.

| Name                          | Where the value comes from                                                                          | Note                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_URL`                | Supabase, project Creators, Project Settings, API                                                   | not secret                                                                                                                             |
| `SUPABASE_PUBLISHABLE_KEY`    | same page, the publishable key                                                                      |                                                                                                                                        |
| `SUPABASE_SERVICE_ROLE_KEY`   | same page, a secret key                                                                             | full access. Handle with care                                                                                                          |
| `RESEND_API_KEY`              | Resend dashboard, API Keys                                                                          |                                                                                                                                        |
| `RESEND_WEBHOOK_SECRET`       | Resend dashboard, Webhooks, the signing secret of the webhook that points at creators.sokosauti.com | its own value, not the SokoSauti one                                                                                                   |
| `PAYSTACK_SECRET_KEY`         | Paystack dashboard, API keys                                                                        |                                                                                                                                        |
| `PAYSTACK_PUBLIC_KEY`         | Paystack dashboard, API keys                                                                        |                                                                                                                                        |
| `PAYSTACK_RELAY_SECRET`       | see 3.1                                                                                             | **same value** as in SokoSauti                                                                                                         |
| `PAYSTACK_ENABLED_CURRENCIES` | copy from Lovable Cloud                                                                             | not secret. Optional                                                                                                                   |
| `DIRECTORY_WEBHOOK_SECRET`    | see 3.1                                                                                             | **same value** as in SokoSauti                                                                                                         |
| `SOKOSAUTI_SYNC_SECRET`       | see 3.1                                                                                             | **same value** as `CREATORS_SYNC_SECRET` in SokoSauti. The code also accepts the older name `CREATORS_SYNC_SECRET`. Set one of the two |
| `SOKOSAUTI_SYNC_URL`          | `https://sokosauti.com`                                                                             | not secret. Optional                                                                                                                   |
| `BOOKING_CRON_SECRET`         | make a **new** long random value. The old one was written in clear text in the old database         | **same value** as the vault secret `booking_cron_secret` (3.4)                                                                         |
| `LOGIN_THROTTLE_KEY`          | make a new long random value                                                                        | optional                                                                                                                               |
| `NODE_ENV`                    | the word `production`                                                                               | not secret                                                                                                                             |

### 3.3 Edge function secrets (SokoSauti only)

Three small programs run inside the SokoSauti Supabase project: `automation-dispatcher`, `execute-automation` and `handle-optout`. Creators has none.

Where they are typed: Supabase dashboard, project SokoSauti, Edge Functions, Secrets. Or with `supabase secrets set` by whoever helps.

| Name                    | Where the value comes from                                                                                         | Note                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| `RESEND_API_KEY`        | see 3.1                                                                                                            | **same value** as the Worker secret  |
| `OPENSMS_API_KEY`       | see 3.1                                                                                                            | **same value** as the Worker secret  |
| `SMS_DELIVERY_SECRET`   | see 3.1                                                                                                            | **same value** as the Worker secret  |
| `OPTOUT_WEBHOOK_SECRET` | copy from Lovable Cloud, or make a new random value and enter the same value at the SMS provider's opt-out webhook | only here. It is not a Worker secret |

Supabase gives these programs the project address and keys by itself. No AI key is needed here.

### 3.4 Vault secrets (inside each new database)

Where they are typed: Supabase dashboard, the project, SQL editor. You paste one prepared line and type the value into it yourself. The line for each is in runbook step P4.3.

| Database  | Name                            | Value                                                               | Who                            |
| --------- | ------------------------------- | ------------------------------------------------------------------- | ------------------------------ |
| SokoSauti | `automation_dispatcher_api_key` | **same value** as the Worker secret `AUTOMATION_DISPATCHER_API_KEY` | you                            |
| Creators  | `booking_cron_secret`           | **same value** as the Worker secret `BOOKING_CRON_SECRET`           | you                            |
| Creators  | `storage_cleanup_secret`        | made by the cron script by itself. Nobody types it                  | assistant, after your go-ahead |

Done when: the scheduled jobs answer 200 after cutover (P4.9). A 401 means the two values of a pair differ.

### 3.5 GitHub repository secrets

Where they are typed: GitHub, the repository, Settings, Secrets and variables, Actions, New repository secret.

| Repository | Name                             | Where the value comes from                                                                         | For            |
| ---------- | -------------------------------- | -------------------------------------------------------------------------------------------------- | -------------- |
| SokoSauti  | `CLOUDFLARE_API_TOKEN`           | 2.5                                                                                                | the deploy job |
| SokoSauti  | `CLOUDFLARE_ACCOUNT_ID`          | 2.5                                                                                                | the deploy job |
| Creators   | `CLOUDFLARE_API_TOKEN`           | 2.5                                                                                                | the deploy job |
| Creators   | `CLOUDFLARE_ACCOUNT_ID`          | 2.5                                                                                                | the deploy job |
| SokoSauti  | `SUPABASE_SOKOSAUTI_DB_URL`      | Supabase, project SokoSauti, Connect, the line "Session pooler", with the database password put in | the copy job   |
| SokoSauti  | `SUPABASE_SOKOSAUTI_SERVICE_KEY` | Supabase, project SokoSauti, Project Settings, API Keys, a secret key                              | the copy job   |
| SokoSauti  | `SUPABASE_CREATORS_DB_URL`       | the same, of project Creators                                                                      | the copy job   |
| SokoSauti  | `SUPABASE_CREATORS_SERVICE_KEY`  | the same, of project Creators                                                                      | the copy job   |

All four copy secrets go into the SokoSauti repository, also the two for Creators. 06-data-copy.md explains the database address in detail. The four copy secrets are removed again after the move (7.2).

### 3.6 Not needed any more

Do not create these on the new hosts. After the move, delete them wherever they were kept:

`LOVABLE_API_KEY`, `LOVABLE_SEND_URL`, `LOVABLE_DB_MIGRATION_URL`, `CLICKHOUSE_API_KEY`, `GOOGLE_MAIL_API_KEY`, `GOOGLE_MAPS_API_KEY`, `OAUTH_ENCRYPTION_KEY`.

---

## 4. The data export

The full guide is 06-data-copy.md. In short:

| #   | What                                                                                                                                                                                                   | Why                                                                                                                                              | Where                                                                                   | Done when                                                                         | Who                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 4.1 | Resume both old databases                                                                                                                                                                              | they are paused, and a paused database cannot be exported                                                                                        | Lovable, each project, its Cloud pages                                                  | the Cloud pages open and show tables                                              | you                                                                                 |
| 4.2 | Export the data of each app. One file per app. Do not open or change it                                                                                                                                | it is the only source of the rows, the users and their passwords                                                                                 | Lovable, each project, Cloud, "Export project data". One export per project in 24 hours | you hold two files                                                                | you                                                                                 |
| 4.3 | Raise the upload limit: SokoSauti 100 MB or more, Creators 500 MB                                                                                                                                      | the export and the largest media file must fit                                                                                                   | Supabase, each project, Storage, Settings                                               | the limit shows the new number                                                    | you                                                                                 |
| 4.4 | Make a private bucket named `migration-import` on each new project and upload that app's export into it, named `export.dump`                                                                           | the copy job reads the export from there                                                                                                         | Supabase, each project, Storage                                                         | the file is listed in the bucket, and the bucket is not public                    | you                                                                                 |
| 4.5 | SokoSauti only: download the three private buckets as zip (`email-assets`, `soko-ai-attachments`, `studio-media`) and upload them into `migration-import`, folder `files`, each named after its bucket | the old platform gives no key for private files                                                                                                  | Lovable, More, Storage; then Supabase Storage                                           | `files/email-assets.zip` and the two others are listed                            | you                                                                                 |
| 4.6 | The four copy secrets on GitHub (3.5)                                                                                                                                                                  | the copy job signs in with them                                                                                                                  | GitHub, SokoSauti repository                                                            | the four names are listed                                                         | you                                                                                 |
| 4.7 | Merge the branch into main in the SokoSauti repository                                                                                                                                                 | GitHub shows the start button of the copy job only then. **After the merge, do not press Publish in Lovable: the new code no longer runs there** | GitHub                                                                                  | the job "Migrate data" is in the Actions list                                     | assistant, after your go-ahead                                                      |
| 4.8 | Run the job "Migrate data" per app: `dry-run`, `load`, `storage`, `reconcile`                                                                                                                          | the copy itself                                                                                                                                  | GitHub, SokoSauti repository, Actions, "Migrate data", "Run workflow"                   | each run ends with a line that starts with `JOB RESULT:` and says it went through | you, or the assistant after your go-ahead                                           |
| 4.9 | Run the two SQL files for stored links                                                                                                                                                                 | some rows hold web addresses of the old project                                                                                                  | Supabase SQL editor of each new project                                                 | each file ends with a small table of what it changed                              | assistant, after your go-ahead. The SokoSauti file needs two values filled in first |

This copy is done once as a trial, well before cutover day, and once more on the day with a fresh export.

---

## 5. Before cutover day

| #   | What                                                                                                                                                                     | Why                                                                                                                                                                                                                               | Done when                                                                           | Who                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1 | Download the media files that Lovable serves, in both repositories (`bun run assets:fetch`), and commit them                                                             | 18 files of SokoSauti (the demo video, partner logos) and 2 of Creators (logo and wordmark) exist only on Lovable. It must happen while the old sites still answer. It could not be done from the machine the code was written on | the folder `public/__l5e` is in both repositories and `bun run assets:check` passes | assistant, after your go-ahead, on a machine that reaches the sites. If that is not possible: you supply the Creators wordmark and logo files, and three picture files of the phone app |
| 5.2 | Apply the three small database changes after the baseline (P1.5a, P1.5b)                                                                                                 | without them automatic messages never send, and a brand whose username changed cannot sign in to Creators                                                                                                                         | the assistant reports the three files as applied                                    | assistant, after your go-ahead                                                                                                                                                          |
| 5.3 | Type the Worker secrets (3.1, 3.2), with staging values where an address differs                                                                                         | the staging sites need them to work                                                                                                                                                                                               | every needed name is listed on each Worker's settings page                          | you                                                                                                                                                                                     |
| 5.4 | Deploy both apps to their staging addresses                                                                                                                              | to test before anything changes for users                                                                                                                                                                                         | the staging addresses show the new build                                            | assistant, after your go-ahead                                                                                                                                                          |
| 5.5 | Add the staging addresses to the Supabase redirect list and to the Turnstile widget                                                                                      | sign-in on staging needs them                                                                                                                                                                                                     | sign-in works on staging                                                            | you                                                                                                                                                                                     |
| 5.6 | Test on staging (P3.10): sign-in with a copied user, Google sign-in, emails, a Paystack test payment, the AI list (P2.8a), the demo video, the link between the two apps | the first real proof that the move works                                                                                                                                                                                          | every line of P3.10 is ticked                                                       | assistant and you together                                                                                                                                                              |
| 5.7 | Ask the SMS provider (OpenSMS) whether a STOP webhook points at the old project                                                                                          | opt-outs must not be lost                                                                                                                                                                                                         | you know the answer                                                                 | you                                                                                                                                                                                     |
| 5.8 | Send the user notice (1.7)                                                                                                                                               | people must know they sign in again                                                                                                                                                                                               | sent                                                                                | you                                                                                                                                                                                     |

---

## 6. Cutover day, in order

Creators first, then SokoSauti, both in one window.

| #    | What                                                                                                                                           | Done when                                                                        | Who                                                                 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 6.1  | Stop writes on both Lovable projects (unpublish or maintenance) and pause their scheduled jobs                                                 | the old sites take no new data                                                   | you                                                                 |
| 6.2  | Make a fresh export of each app and download the three private buckets again (4.2, 4.5). Upload them in the place of the trial files           | the new files are in `migration-import`                                          | you                                                                 |
| 6.3  | Run the copy job again per app: `dry-run`, `load` with the box ticked and the app name typed, `storage`, `reconcile`. Then the two SQL files   | each run ends with a good `JOB RESULT:` line                                     | you, or the assistant after your go-ahead                           |
| 6.4  | Create the vault secrets (3.4)                                                                                                                 | the two lines ran without error                                                  | you                                                                 |
| 6.5  | Type the edge function secrets (3.3). Deploy the three edge functions                                                                          | the three functions are listed in the Supabase dashboard                         | you for the secrets; assistant, after your go-ahead, for the deploy |
| 6.6  | Set the Worker secrets to their final values (addresses on the public domains). Deploy both apps                                               | both Workers show the new build                                                  | you for the secrets; assistant, after your go-ahead, for the deploy |
| 6.7  | Point the domains at the Workers: creators.sokosauti.com, then sokosauti.com and www                                                           | both sites answer from Cloudflare Workers                                        | assistant, after your go-ahead, or you in Cloudflare DNS            |
| 6.8  | Move the email sender domains from Lovable to Resend (DNS records)                                                                             | Resend shows both domains as verified. Email is down for a short time until then | assistant, after your go-ahead, or you in Cloudflare DNS            |
| 6.9  | Create the scheduled jobs: Creators (4 jobs), then SokoSauti (16 jobs). Hold the two message jobs back if you chose a later day (1.4)          | 15 minutes later the jobs show as succeeded and their calls answer 200           | assistant, after your go-ahead                                      |
| 6.10 | Provider dashboards: Resend webhooks point at both apps; send a Paystack test event; point the STOP webhook at the new project if there is one | each test arrives                                                                | you                                                                 |
| 6.11 | Check: sign in on both sites, one payment, one email, one SMS, the brand sign-in on Creators, one AI answer                                    | all work                                                                         | you and the assistant                                               |

The way back, while the Lovable projects are untouched: point the domains at Lovable again. Data written to the new databases in the meantime would have to be carried back by hand. So keep the window short.

---

## 7. After the move

| #   | What                                                                                                                            | Why                                                                                     | Done when                                          | Who                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------- |
| 7.1 | Delete the bucket `migration-import` on both new projects                                                                       | it holds the export, and the export holds every user's data and the old backup password | the bucket is gone on both                         | you                                    |
| 7.2 | Remove the four copy secrets from GitHub. Delete the export files and the zips from your own devices                            | they are no longer needed and they open the databases                                   | the four names are gone                            | you                                    |
| 7.3 | Change the ClickHouse backup password (1.6)                                                                                     | it was readable in the old database and in the export                                   | changed, or the user is deleted                    | you                                    |
| 7.4 | Remove the staging addresses from the Supabase redirect list and the Turnstile widget. The assistant removes them from the code | staging addresses must not stay trusted                                                 | done in both places                                | you, and assistant after your go-ahead |
| 7.5 | Delete the secrets that are not needed any more (3.6)                                                                           | less to leak                                                                            | gone from the old secret store and from your notes | you                                    |
| 7.6 | Watch for two weeks: sign-ins, emails, payments, scheduled jobs                                                                 | to be sure before the way back is closed                                                | two clean weeks                                    | assistant and you                      |
| 7.7 | Only then: close the old side. Remove Lovable Cloud on both projects and unpublish the Lovable hosting                          | closing it deletes the old data for good. After this there is no way back               | you decided that the move is checked               | you                                    |
