
## Goal

Replace the placeholder "Premium waitlist" flow with a real, paid Premium subscription gated by Paystack. Move the upgrade UI out of `/collaborations` and into `/settings`. Wire the first 50 redemptions of promo `betacreator-50` to grant 1 month free. After upgrade: user becomes verified (blue tick), Collabs unlocks, ads are hidden, social handles are stored for the marketplace listing. Retire the old "first 100 free verification" rule entirely.

## Scope corrections (please confirm before I build)

1. **Retiring** the existing `request_verification` RPC + "first 100 free blue ticks" rule. Going forward, **verification is a side-effect of an active premium grant** — no standalone verification flow. The "Request blue tick" UI is removed.
2. **Follower-count verification from Instagram/TikTok/X is NOT free or simple.** Real follower counts require either:
   - **Official APIs** (Instagram Graph API needs a Facebook app + business account login per creator; TikTok Display API needs OAuth per creator; X API v2 paid tier ≥ $200/mo).
   - **Scraping** (against ToS, fragile, will get our IP blocked).
   
   For v1 I'll store the handles + URLs and mark follower counts as "self-reported, unverified". We can layer official-API verification later per platform. **Otherwise this becomes a multi-week project.** Confirm v1 = self-reported is OK.
3. **Marketplace push** — I'll wire the outbound webhook (`push-to-marketplace`) per the spec you already drafted, firing on grant activation / profile edit / grant expiry. The receiver on `sokosauti.com` is your separate task.

## Architecture

```text
Settings page
  └─ "Go Premium" card
       └─ Paystack Inline popup ($20 USD → KES at Paystack's rate, or fixed KES — see Q below)
              ├─ Promo: betacreator-50 → server validates slot, charges 0, marks paid
              └─ Normal: charges $20, Paystack returns reference
                     ↓
            /api/public/webhooks/paystack  (HMAC-SHA512 verified)
                     ↓
            insert premium_grants row + flip profiles.is_premium + verified
                     ↓
            fire push-to-marketplace webhook (HMAC-SHA256 to sokosauti.com)
```

## Database changes (one migration)

- **`premium_grants`** table: `id`, `creator_id` (uniq, FK auth.users), `grant_type` ('promo_beta50' | 'paid'), `paystack_reference` nullable, `amount_cents` nullable, `currency` nullable, `granted_at`, `expires_at` (granted_at + 1 month), `is_active` bool, `cancelled_at` nullable. RLS: creator reads own, service-role full.
- **`profiles`** new columns: `instagram_handle`, `tiktok_handle`, `x_handle` (all text nullable), `instagram_followers`, `tiktok_followers`, `x_followers` (int nullable, self-reported), `social_verified_at` (nullable — reserved for future).
- **`promo_redemptions`** table: `id`, `code` ('betacreator-50'), `user_id` (uniq per code), `redeemed_at`. Used to count remaining slots atomically.
- **RPC `claim_beta50_slot(_user_id uuid)`**: SECURITY DEFINER, takes advisory lock, returns `granted` | `exhausted` | `already_claimed`. Inserts both a `promo_redemptions` row and a `premium_grants` row in one transaction.
- **RPC `activate_paid_grant(_user_id uuid, _ref text, _cents int, _currency text)`**: SECURITY DEFINER, only callable by service_role. Inserts paid grant, flips `is_premium = true`, `verified = true`.
- **RPC `beta50_slots_remaining()`**: returns `50 - count(promo_redemptions where code='betacreator-50')`.
- **Drop / remove from UI**: `request_verification` RPC stays in DB (harmless) but no UI calls it. The legacy "first 100 free verification" is dead.
- **GRANTs**: standard pattern — `authenticated` SELECT own, `service_role` ALL.

## Paystack integration

- Secrets needed (I'll request via `add_secret`):
  - `PAYSTACK_SECRET_KEY` (server)
  - `PAYSTACK_PUBLIC_KEY` (also stored as `VITE_PAYSTACK_PUBLIC_KEY` for the Inline JS)
  - `PAYSTACK_WEBHOOK_SECRET` (Paystack signs with the secret key itself via HMAC-SHA512, so this is the same as `PAYSTACK_SECRET_KEY` — no extra secret needed)
- Server fn `createPaystackUpgrade` (auth required):
  - Input: `{ promo_code?: string }`.
  - If `promo_code === 'betacreator-50'`: call `claim_beta50_slot`. If granted → return `{ kind: 'free', ok: true }`, no Paystack call. If exhausted → 4xx with message.
  - Else: initialize Paystack transaction (`POST https://api.paystack.co/transaction/initialize`) for $20 (= 2000 cents USD, OR fixed KES — see Q). Pass `metadata.user_id`. Return `{ kind: 'paid', access_code, reference }`.
- Client (Settings): loads `https://js.paystack.co/v2/inline.js` lazily, opens popup with `access_code`. On success: poll `verifyPaystackUpgrade` server fn (which calls Paystack `/transaction/verify/:ref`) — webhook is the source of truth but verify gives instant UI feedback.
- Server route `/api/public/webhooks/paystack` (POST): verify `x-paystack-signature` (HMAC-SHA512 of raw body with `PAYSTACK_SECRET_KEY`). On `charge.success` with our metadata → call `activate_paid_grant` → fire marketplace webhook.

## Marketplace outbound webhook

- New server-only helper `pushToMarketplace(creatorId, event)` in `src/lib/marketplace.server.ts`.
- Triggers from: `activate_paid_grant` (via webhook handler), `claim_beta50_slot` (via the server fn), profile update server fn (if `is_premium`), and a cron-style server fn for expiries (manual for now; pg_cron later).
- Posts to `MARKETPLACE_WEBHOOK_URL` with `X-SokoSauti-Signature` HMAC-SHA256 using `MARKETPLACE_WEBHOOK_SECRET`. 3 retries with backoff. Logs to `marketplace_sync_log` table.
- These two secrets won't exist yet — I'll add them but the push will no-op until both are set (and log a warning). That way the upgrade flow ships now and marketplace sync activates once the sokosauti.com receiver is built.

## UI changes

- **`/settings`**: new "Subscription" section with:
  - Current tier badge.
  - If not premium: "$20/month — verified blue tick · brand collabs · marketplace listing · ad-free". Promo code input. "Upgrade" button → Paystack popup.
  - Social handles form (Instagram / TikTok / X handle + self-reported follower count, all optional). Save independently of upgrade.
  - If premium: "Premium until {expires_at}", cancel button (sets `cancelled_at`, lets it run to `expires_at`).
- **`/collaborations`**: keep the "Premium required" upsell screen but the CTA button becomes `<Link to="/settings">Go Premium in Settings</Link>` — no in-page upgrade.
- **Public profile `/c/$handle`**: show blue tick only when `is_premium && verified`. Show social handle chips when present.

## Files I'll touch

```text
NEW  src/lib/paystack.functions.ts        — createPaystackUpgrade, verifyPaystackUpgrade, cancelPremium
NEW  src/lib/paystack.server.ts           — Paystack REST helpers (init, verify)
NEW  src/lib/marketplace.server.ts        — pushToMarketplace + HMAC + retry + log
NEW  src/routes/api/public/webhooks/paystack.ts — webhook receiver
NEW  src/components/PaystackUpgradeCard.tsx — Settings UI
EDIT src/routes/settings.tsx              — mount new card + social handles form
EDIT src/routes/collaborations.tsx        — remove inline upgrade, link to /settings
EDIT src/lib/creator-profile.functions.ts — remove requestVerification UI usage; add social handles to public profile
EDIT src/lib/account.functions.ts         — extend updateProfile to accept social handles
EDIT src/routes/c.$handle.tsx             — render social chips, fix verified condition
MIG  supabase/migrations/xxx.sql          — premium_grants, promo_redemptions, RPCs, GRANTs, profile cols
```

## Open questions before I start

1. **Currency**: Paystack settles in your account's currency. Is your Paystack account **KES (Kenya)** or **USD**? If KES, $20 ≈ what fixed KES amount should I hardcode (e.g. KES 2,600)? FX conversion live at checkout adds friction.
2. **Cancellation semantics**: when a user cancels, premium stays active until `expires_at`, then `is_premium = false` + marketplace `deleted` webhook fires. Confirm.
3. **Auto-renewal**: Paystack supports subscriptions (plans + auth tokens). For v1 I'll do **single one-month charges, no auto-renew** — user gets a reminder + re-upgrade prompt at expiry. Auto-renew is a follow-up. OK?

Reply with answers to those 3 + confirm "self-reported follower counts for v1" and I'll ship the migration + code in the next turn.
