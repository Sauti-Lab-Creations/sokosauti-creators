# Cloudflare for AI and compute (supersedes D6 in 00-README.md)

Account state (via Cloudflare connector, 2026-11-06): one Worker `sokosauti` (created 2026-10-10, never wired to DNS), no R2 buckets, no Hyperdrive configs. The zone `sokosauti.com` is on Cloudflare DNS, unproxied.

## 1. AI: Cloudflare AI Gateway replaces the Lovable AI gateway 1:1

Today (`src/lib/server/shared/inference.ts`): Claude (own key) -> Cerebras (own key) -> Lovable AI Gateway (`https://ai.gateway.lovable.dev/v1`, header `Lovable-API-Key`), which served Google models by `provider/model` id: `google/gemini-3.6-flash`, `google/gemini-2.5-flash`, `google/gemini-3-pro-image-preview`, `google/gemini-3.1-flash-image` (`studio/render.ts`), plus `scrape-leads.ts`, `ad-strategy-engine`, `ai-generate`, `analyze-product-image`, `extract-brand`, `predict-churn`, `mcp/aiTools.ts`.

Replacement: AI Gateway's unified REST API, OpenAI-compatible, same `provider/model` ids, **Unified Billing** (no Google/OpenAI keys to manage; prepaid Cloudflare credits), logs, caching, rate limits, per-user **spend limits**, guardrails.

| Lovable | Cloudflare |
|---|---|
| `POST https://ai.gateway.lovable.dev/v1/chat/completions` | `POST https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1/chat/completions` (OpenAI SDK compatible) |
| `POST .../v1/images/generations` | `POST .../ai/run` universal endpoint with an image model (see below) |
| `Lovable-API-Key: …` | `Authorization: Bearer $CLOUDFLARE_AI_TOKEN` (+ `cf-aig-gateway-id: sokosauti`) |
| `google/gemini-3.6-flash` | same id (Google provider via gateway), or `anthropic/claude-sonnet-4-5` etc. |

Inside the Worker there is a second option with **no secret at all**: the `AI` binding (`env.AI.run("google/gemini-3.6-flash", {...}, { gateway: { id: "sokosauti" } })`). Recommended for the Worker; the REST form stays for local dev/tests.

Provider plan:
- **Text (Standard/Fast tiers)**: Anthropic Claude through the gateway. Choose BYOK (store `ANTHROPIC_API_KEY` in the gateway, billed by Anthropic) or Unified Billing (billed in Cloudflare credits). Either way the code path is one base URL.
- **Cerebras**: keep as BYOK provider on the gateway (`cerebras/…`) or drop; it serves no metered feature today.
- **Image generation** (`studio/render.ts`, `IMAGE_MODEL`): first choice `google/gemini-3.1-flash-image` via the gateway if listed in the catalog; otherwise `black-forest-labs/flux-2-pro-preview` ($0.03 first MP) or `bytedance/seedream-4.0` ($0.03/image). `render.ts` must switch from `/images/generations` + SSE to `/ai/run` (sync response, base64/URL), and `aiPrices.ts` gets a new rate-card row.
- **Transcription** (`transcribe.ts`): Workers AI `@cf/openai/whisper-large-v3-turbo` via the binding.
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
- Claude and all other models: **Unified Billing** on the AI Gateway; no Anthropic key stored.
- The six HTTP-calling pg_cron jobs move to **Worker Cron Triggers**; pure-SQL jobs stay in pg_cron.
- Lead search kept with **Firecrawl only**; the Google Places lookup is removed (no Places key).
