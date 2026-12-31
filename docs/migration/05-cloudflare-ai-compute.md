# Cloudflare for AI and compute (supersedes D6 in 00-README.md)

**Read this first (31 Dec 2026).** The plan below was written on 6 Nov 2026. The code of 30 Dec 2026 took a simpler road in several places. Where the two differ, this box is right.

- **AI.** The app does not use the Workers AI binding, the `/ai/run` endpoint or a Workers AI speech-to-text model. It calls an OpenAI-compatible gateway over HTTPS, named by three settings: `AI_GATEWAY_URL` (the base address), `AI_GATEWAY_API_KEY` (a Cloudflare API token that may use AI Gateway) and the optional `AI_GATEWAY_ID` (the gateway's name). The code is `src/lib/server/shared/aiGateway.ts`; the full description is docs/ai-gateway.md in the SokoSauti repository. `lovable-ai.ts` was deleted, not renamed.
- **Not confirmed.** No call was made to a real gateway. Pictures in Creative Ads, image edits and voice notes use request shapes that Cloudflare's documentation does not confirm, and they are expected to fail there as written. They must be tested on staging before go-live (runbook P2.8a). Text is expected to work.
- **Text providers.** `ANTHROPIC_API_KEY` and `CEREBRAS_API_KEY` are optional Worker secrets. With neither set, text goes through the gateway (the decision of 6 Nov 2026: Unified Billing, no provider key stored).
- **Lead search.** Firecrawl only. The Google Places lookup is removed; no Places key exists.
- **Scheduled jobs.** The six jobs that call a URL did not move to Worker Cron Triggers. They stay in pg_cron and call the app through pg_net, made by the scripts `docs/migration/scripts/cron-sokosauti.sql` and `cron-creators.sql` (runbook P4.9). The key check that failed with 401 is fixed by a new key in two places (runbook P4.3) and, for the two automation jobs, by the migration of runbook P1.5a.
- **Long automations.** No Workflows. The three kept edge functions run on Supabase as before (runbook P4.5).
- **Media.** No R2 bucket and no `assets.sokosauti.com`. The files Lovable served go into `public/__l5e` of each repository and are served by the Worker's static files; the SokoSauti demo video goes through `/ranged` for byte ranges (runbook P0.9, P2.10).
- **Credits and metering.** Unchanged. No gateway spend limits were set up, and no new price version was added; the cost estimates still use the earlier gateway's route factor.
- **Account state.** The state described below is that of 6 Nov 2026 and was not read again.

Owner inputs for this page today: a Cloudflare AI Gateway with Unified Billing and credits, a Cloudflare API token for it, the two deploy secrets, and Workers Paid before the cutover (07-owner-checklist.md, sections 2 and 3).

---

## The plan of 6 Nov 2026 (history)

Account state (via Cloudflare connector, 2026-11-06): one Worker `sokosauti` (created 2026-10-10, never wired to DNS), no R2 buckets, no Hyperdrive configs. The zone `sokosauti.com` is on Cloudflare DNS, unproxied.

## 1. AI: Cloudflare AI Gateway replaces the Lovable AI gateway 1:1

On 6 Nov 2026 (`src/lib/server/shared/inference.ts`): Anthropic (own key) -> Cerebras (own key) -> Lovable AI Gateway (`https://ai.gateway.lovable.dev/v1`, header `Lovable-API-Key`), which served Google text and image models by `provider/model` id (the image model in `studio/render.ts`), plus `scrape-leads.ts`, `ad-strategy-engine`, `ai-generate`, `analyze-product-image`, `extract-brand`, `predict-churn`, `mcp/aiTools.ts`.

Replacement: AI Gateway's unified REST API, OpenAI-compatible, same `provider/model` ids, **Unified Billing** (no Google/OpenAI keys to manage; prepaid Cloudflare credits), logs, caching, rate limits, per-user **spend limits**, guardrails.

| Lovable | Cloudflare |
|---|---|
| `POST https://ai.gateway.lovable.dev/v1/chat/completions` | `POST https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1/chat/completions` (OpenAI SDK compatible) |
| `POST .../v1/images/generations` | `POST .../ai/run` universal endpoint with an image model (see below) |
| `Lovable-API-Key: …` | `Authorization: Bearer $CLOUDFLARE_AI_TOKEN` (+ `cf-aig-gateway-id: sokosauti`) |
| a `provider/model` id | the same id (the provider is reached through the gateway) |

Inside the Worker there is a second option with **no secret at all**: the `AI` binding (`env.AI.run("<provider/model>", {...}, { gateway: { id: "sokosauti" } })`). Recommended for the Worker; the REST form stays for local dev/tests.

Provider plan:
- **Text (Standard/Fast tiers)**: Anthropic models through the gateway. Choose BYOK (store `ANTHROPIC_API_KEY` in the gateway, billed by Anthropic) or Unified Billing (billed in Cloudflare credits). Either way the code path is one base URL.
- **Cerebras**: keep as BYOK provider on the gateway (`cerebras/…`) or drop; it serves no metered feature today.
- **Image generation** (`studio/render.ts`, `IMAGE_MODEL`): first choice the same Google image model via the gateway if listed in the catalog; otherwise one of two other image models in the catalog (about $0.03 an image). `render.ts` must switch from `/images/generations` + SSE to `/ai/run` (sync response, base64/URL), and `aiPrices.ts` gets a new rate-card row.
- **Transcription** (`transcribe.ts`): a Workers AI speech-to-text model via the binding.
- **Video** (`higgsfield.ts`) and **voice flows** (`elevenlabs.ts`): stay direct; they are not Lovable-dependent.
- **Lead scraping** (`scrape-leads.ts`): Firecrawl stays direct; Google Places moves from `connector-gateway.lovable.dev` to the Places API with an owner key (`GOOGLE_PLACES_API_KEY`), or Cloudflare Browser Rendering for the scraping half.
- **Credits/metering** (`aiLedger.ts`, `aiCreditEquation.ts`): unchanged; the gateway reports token usage in the OpenAI `usage` shape. Add gateway **spend limits** keyed by user id (`cf-aig-metadata`) as a hard backstop under the app's own credit system.

Code change size: `lovable-ai.ts` becomes `cloudflare-ai.ts` (base URL + headers), `inference.ts` provider table edit, `render.ts` image call rewrite, `transcribe.ts` binding, `scrape-leads.ts` Places URL. Everything else keeps the OpenAI message format.

## 2. Compute: what runs where on Cloudflare

| Need | Cloudflare primitive | Notes |
|---|---|---|
| SSR + `/api/*` routes (both apps) | **Workers** (Paid plan), one per app; reuse the existing `sokosauti` Worker name, add `sokosauti-creators` | TanStack Start `cloudflare_module` target, `nodejs_compat`; custom domains `sokosauti.com` / `creators.sokosauti.com` |
| Secrets | Worker secrets (`wrangler secret put`) | names in 01-inventory.md |
| Jobs that are HTTP calls from pg_cron to `/api/public/*` (ai-refund-alert, ai-budget-alert, storage-cleanup, ad-tick, booking-invites, creators storage-cleanup) | **Cron Triggers** on the Worker (`scheduled()` handler) | removes the pg_net + dispatcher-key path that is already failing with 401s; pure-SQL pg_cron jobs stay in Postgres |
| Long automations (`automation-dispatcher` churn/inactive runs, Soko AI SSE > 60 s) | **Workflows** (durable, retried steps) | Workers themselves have no wall-clock limit on fetch-bound work, but CPU time is capped; Workflows make multi-step runs restartable |
| Media Lovable served from its R2 (`/__l5e/assets-v1/*`, 18 files) | **R2** bucket `sokosauti-assets` with custom domain `assets.sokosauti.com` | user uploads stay in Supabase Storage (RLS, signed URLs) |
| Email/notification fan-out, `dead_letter_queue` | **Queues** (later) | pgmq is dead on both DBs; optional phase |
| Bot protection | **Turnstile** | already used (`turnstile.ts`); move the site key to your own account |
| Direct Postgres from Workers | **Hyperdrive** | not needed: no server code opens a pg connection (`drizzle` is migrations-only); all data goes through supabase-js |

Not needed: D1, KV (session state lives in Supabase), Durable Objects (no realtime fan-out on the server side), Containers (no Node-only code found).

## 3. Owner inputs for this section
- `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit, Workers Routes, DNS:Edit, AI Gateway:Edit, Workers AI:Read), Workers Paid plan.
- AI Gateway named `sokosauti` with Unified Billing enabled and a credit top-up; decision on BYOK vs unified for Anthropic.
- `GOOGLE_PLACES_API_KEY` (if lead search is kept).

## 4. Decisions taken (2026-11-06)

Of these three, the first and the third hold. The second was not carried out: the jobs stay in pg_cron (see the box at the top).
- All models: **Unified Billing** on the AI Gateway; no Anthropic key stored.
- The six HTTP-calling pg_cron jobs move to **Worker Cron Triggers**; pure-SQL jobs stay in pg_cron.
- Lead search kept with **Firecrawl only**; the Google Places lookup is removed (no Places key).
