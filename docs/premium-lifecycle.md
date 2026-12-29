# Premium lifecycle (creators app)

Creators Premium follows SokoSauti's subscription lifecycle rule for rule. The
contract is SokoSauti's
[`docs/subscription-lifecycle.md`](https://github.com/Sauti-Lab-Creations/sokosauti/blob/main/docs/subscription-lifecycle.md)
(in the `sokosauti` repo). This page lists only what is different here, the
markers both apps rely on to share one Paystack merchant account, and where
the code lives.

## Sync rule

- A change to SokoSauti's lifecycle (its doc, `src/lib/plan-lifecycle.ts`, the
  pure rules in `src/lib/server/shared/paystackFulfill.ts`, the settle SQL, the
  billing page's states and copy) is ported to this app **in the same
  release**, with its tests (`tests/billing/planLifecycle.test.ts` and
  `tests/billing/fulfillRules.test.ts` are ports of SokoSauti's
  `tests/planLifecycle.test.ts` and `tests/paystackFulfillRules.test.ts`).
  The two Lovable repos have no shared package, so the copy is deliberate.
- The ownership markers below are a contract with SokoSauti's event router
  (`src/lib/server/shared/paystackRouting.ts` there). Change them only in both
  apps at once.

## What is different here

| Topic                                 | SokoSauti                                                                           | Creators                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plans                                 | Free, Lite (`lite`), Pro (`starter`), Premium (`pro`), Enterprise                   | Free (`free`, tier 0) and Premium (`premium`, tier 1). Never the SokoSauti keys.                                                                                                                                                                                                                                                                           |
| Prices (minor units)                  | `src/lib/pricing-table.ts`                                                          | `src/lib/billing/pricing.ts`: KES 65,000 / 624,000 and USD 500 / 4,800 (monthly / yearly; yearly = monthly × 12 less 20%).                                                                                                                                                                                                                                 |
| Currencies                            | KES, NGN, GHS, USD                                                                  | KES (default, first) and USD, clamped to `PAYSTACK_ENABLED_CURRENCIES` (default `KES,USD`). Channels: KES = mobile money, card, bank transfer; USD = card.                                                                                                                                                                                                 |
| What a payment grants                 | Plan limits plus AI/SMS credits (`grant_plan_credits`, × 12 yearly)                 | Nothing but the entitlement: the `premium_subscriptions` row. A trigger (`sync_profile_from_premium`) mirrors it into `profiles.is_premium` / `verified` / `premium_expires_at`, and fulfilment pushes the creator to the SokoSauti creator directory (`pushToDirectory(userId, 'upserted')`, best effort). No credits, top-ups, usage limits or daily resets. |
| Billing table                         | `public.subscriptions`                                                              | `public.premium_subscriptions` (`public.subscriptions` here holds fans following creators). Same columns, except the retry check reads `last_payment_reference` (a Paystack reference) instead of `paystack_reference`.                                                                                                                                    |
| Other tables                          | `subscription_secrets`, `paystack_plans`, `payment_fulfillments`, `paystack_events` | `premium_subscription_secrets`, `paystack_plans` (plan is always `premium`), `payment_fulfillments`, `paystack_events` (with `source` = `relay` or `direct`).                                                                                                                                                                                              |
| SQL                                   | `ensure_free_subscription`, `settle_subscription_periods`, `settle_my_subscription` | `ensure_premium_row`, `settle_premium_periods`, `settle_my_premium`. Same two settle rules (ends now / 7-day grace), without the free AI credit line.                                                                                                                                                                                                      |
| Ledger                                | —                                                                                   | Every Paystack payment also writes a `premium_grants` row (`grant_type 'paid'`, expiry = the new period end).                                                                                                                                                                                                                                              |
| Webhook                               | Owns the merchant account's only webhook URL                                        | Receives the events SokoSauti routes to it on `/api/public/webhooks/paystack-relay`. The direct route `/api/public/webhooks/paystack` runs the same handler but nothing posts to it today.                                                                                                                                                                 |
| Unknown plan code on a charge         | Throws (500, Paystack retries)                                                      | Ignored: on a shared merchant account a plan that is not ours is SokoSauti's. A plan lookup that fails (Paystack down) still throws, so the event is retried.                                                                                                                                                                                              |
| Account deletion, sweeps, stale guard | Customer-wide calls filtered to SokoSauti plans                                     | Customer-wide calls filtered to creators plans (`findActiveSubscriptions` / `disableAllActiveSubscriptions` always filter).                                                                                                                                                                                                                                |
| Downgrade dialog                      | Lists credits and limits                                                            | Lists what switches off, per account kind (`premiumLosses`, `src/components/billing/copy.ts`): a creator loses the verification badge, the Creator Directory profile, booking requests in Collabs and the rate card, and the booking link; a brand loses the verification badge. (Video normalisation is a background duty, never listed.)                                                                                                                                                                                                             |
| Launch                                | —                                                                                   | Every creator who has or had Premium keeps it for one year from the day they first activated it (the one-off `backfill_premium_subscriptions` call in 0010): yearly, `auto_renew = false`, no Paystack subscription; they renew by paying at the end.                                                                                                      |

Everything else is the same: upgrades are paid now (Free → Premium starts now,
monthly → yearly starts at the current period end), renewals and early
payments extend from the current end, downgrades (Premium → Free, yearly →
monthly) are scheduled for the period end and can be undone, a reusable card
is subscribed after the charge (start date = the period end, rounded up to the
whole hour), mobile money / bank transfer count down, a declined renewal ends
the plan at the period end, and each payment applies exactly once
(`payment_fulfillments` claim) after an amount and currency check.

## Directory profile gate

Premium lists the creator in the SokoSauti creator directory, so a new Premium
needs the fields that listing shows and filters on: profile photo, display
name, a bio of at least 30 characters, niche, region, city and at least one
language (`listingGaps` in `src/lib/billing/listing-readiness.ts`; cover image
and social handles stay optional). It is checked only where Premium starts
before any money moves: `startPremiumCheckout` (before the Paystack
transaction exists). A renewal is never held to it (`renewsPremium`: Premium
now, or ended within 14 days). Verify, webhooks and fulfilment never check it:
money that has moved is always honoured. `myPremiumBilling` returns the same
gaps so /billing shows a checklist and holds its pay buttons.

The start gates alone cannot hold the listing: a creator can clear a field
while a checkout is open (or keep Paystack's hosted page and pay later), clear
one after upgrading, or have bought Premium before the gate existed. So the
same rule is also enforced where every listing passes, `pushToDirectory`
(`src/lib/directory.server.ts`): an `upserted` push for a profile with any
gap sends SokoSauti nothing and logs `skipped: listing profile incomplete
(…)` in `directory_sync_log`. It does not send `is_premium=false` instead:
SokoSauti's listing route never unverifies or shortens a listing, so
that would only copy the blanks onto a live listing. The last complete listing
stays as it was and leaves `influencers_public` when its `premium_expires_at`
passes (renewals are not forwarded meanwhile); the first push after the
profile is complete again (any profile save, a photo upload) relists it with
the current period. No payment is refused over it. `myPremiumBilling` returns
these `profileGaps` too, so /billing shows a renewing creator "Your directory
listing is on hold" with the same checklist (no button is held), and the
Settings Premium card says the same.

## Hosted checkout and the Android app

Phones and the Android app (a Trusted Web Activity, whose user agent always
says Android) get Paystack's hosted page, not the popup
(`shouldUseHostedCheckout` in `usePaystackCheckout`). The page sends two URLs
on its own origin, which `startPremiumCheckout` keeps only on an allowed origin
(`safeCallbackUrl`, `safeCancelUrl`): `callback_url`
`/billing?checkout=success` (Paystack adds `trxref` and `reference`; the page
verifies, retries once after 3 s, then leaves it to the webhook relay) and,
for the hosted page only, `metadata.cancel_action`
`/billing?checkout=cancelled&cancelled_ref=<reference>` (`cancelActionUrl`
adds the server-generated reference after `safeCancelUrl` checks the origin).
Both land in the same tab, so the app keeps app mode (sessionStorage) and
`/billing` is in its `APP_PATHS`. M-Pesa's STK push and 3-D Secure normally
finish on Paystack's page before it redirects, but Cancel on that page does
not stop an STK prompt the buyer already approved, or one still on the phone,
and a bank transfer can finish after the page is closed; the webhook applies
those. So the cancel return never assumes nothing was charged: it verifies
`cancelled_ref` once (`cancelledOutcome` in `checkout-return.ts`). Paystack's
`success` is applied and shown like a success return; only its final answer
(`abandoned`, `failed`, `reversed`: verify's `not_successful`) says "Checkout
cancelled · Nothing was charged."; anything else (still processing, a failed
call, no reference) says "Checkout closed · If you approved a payment, your
Premium updates in a moment." and refreshes again after 5 s. The page then
clears the query. Whether the app shows any of this is
`APP_PURCHASES` (`src/lib/appPurchases.ts`; see AGENTS.md).

## Shared merchant account: ownership markers

One Paystack merchant serves both apps, and Paystack keys customers by email,
so one person can be one Paystack customer in both. A brand's SokoSauti plan
and a creator's Premium are separate subscriptions with separate entitlements
(the two Supabase projects have different user ids). These markers tell the
apps apart:

1. **Plan name.** Creators plans are named exactly
   `SokoSauti Creators Premium · {Monthly|Yearly} · {KES|USD}`
   (`PAYSTACK_PLAN_PREFIX = 'SokoSauti Creators'`). SokoSauti's are
   `SokoSauti {Lite|Pro|Premium} · …`. Never create a plan by hand whose name
   starts with `SokoSauti Creators` unless it is a creators plan, and never
   give a creators plan another name. This app accepts a plan only when its
   name has the prefix **and** its currency, amount and interval match a cell
   of `PRICING` (`matchCreatorsPlan`); it never matches on price alone.
2. **Checkout metadata.**
   `{ app: 'creators', purpose: 'creator_premium', user_id, plan: 'premium', billing, currency, source: 'creators_inline' }`.
   The pre-lifecycle purpose `premium_subscription_1mo` is still recognised
   (one month of Premium).
3. **Reference.** `SSC-PREMIUM-{MONTHLY|YEARLY}-{yyyymmdd}-{RAND10}` (letters,
   digits and hyphens only; Paystack rejects underscores). Legacy:
   `ss_premium_…`.

**Routing.** SokoSauti decides the owner of each event before running any of
its own handlers and relays creators-owned events here with the raw body,
signed: `X-Relay-Timestamp: <ms>`,
`X-Relay-Signature: sha256=HMAC-SHA256(PAYSTACK_RELAY_SECRET, "<ts>.<raw body>")`.
This app rejects a timestamp more than five minutes off. If this app answers
anything but 2xx (or does not answer within 20 s), SokoSauti answers Paystack
500 and Paystack redelivers; both sides are idempotent.

**Defence in depth.** The relay handler (`handleCreatorsPaystackEvent`) checks
ownership again and answers 200 `ignored` with no database writes unless the
event carries creators metadata or a creators reference, is on a creators plan
code, or names a subscription code held by a `premium_subscriptions` row.

| Event                                                        | Handling here                                                                                                                                                                                                                     |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `charge.success`                                             | `fulfillPremiumPayment` — the only event that activates. Resolution order: creators metadata (or invoice metadata), the subscription code's row, then the creators plan code plus the customer code and saved card authorization. |
| `subscription.create`                                        | Adopt or refresh the subscription handle (newest wins, only on creators plans). Throws for one of our plans with no matching account, so Paystack retries.                                                                        |
| `subscription.not_renew`, `subscription.disable`             | Only for the row's current code: `cancel_at_period_end`, `auto_renew = false`, `pending_plan = 'free'` when nothing is pending; disable also clears the next payment date and settles at once.                                    |
| `invoice.create`, `invoice.update`, `invoice.payment_failed` | Email token and next payment date; `payment_failed_at` only when newer than the last activation.                                                                                                                                  |
| anything else                                                | Ignored. Refunds of creators payments stay manual.                                                                                                                                                                                |

## Code map

| File                                                              | What                                                                                                                                            |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/billing/pricing.ts`                                      | Price table, currencies, plan names, metadata and reference markers. Pure.                                                                      |
| `src/lib/billing/plan-lifecycle.ts`                               | Port of SokoSauti's `plan-lifecycle.ts` (upgrade / downgrade, periods, renewal). Pure.                                                          |
| `src/lib/billing/payment-methods.ts`                              | Channels per currency and their labels. Pure.                                                                                                   |
| `src/lib/billing/checkout-return.ts`                              | Hosted checkout return URLs (`?checkout=success`, `?checkout=cancelled&cancelled_ref=`), how /billing reads them, what a cancel says. Pure.     |
| `src/lib/billing/listing-readiness.ts`                            | The directory profile rule a new Premium must meet, and the start-or-renewal decision. Pure.                                                  |
| `src/lib/billing/listing-readiness.server.ts`                     | The profile gate as the Paystack start path runs it.                                                                                            |
| `src/lib/billing/fulfill-rules.ts`                                | Fulfilment rules (metadata fallback, expected amount, stale guard, renewal terms, notBefore, billing inference) and the ownership checks. Pure. |
| `src/lib/paystack.server.ts`                                      | `paystackRequest`, `paystackMode`, `toPaystackDate`, checkout init / verify, webhook signature.                                                 |
| `src/lib/billing/paystack-plans.server.ts`                        | Creators Paystack plans (create, cache, look up by code).                                                                                       |
| `src/lib/billing/paystack-customers.server.ts`                    | Paystack customer per account.                                                                                                                  |
| `src/lib/billing/paystack-subscriptions.server.ts`                | The subscription handle and every Paystack subscription call, filtered to creators plans.                                                       |
| `src/lib/billing/activate.server.ts`                              | `activatePremium`: the row update, card secret and ledger row.                                                                                  |
| `src/lib/billing/fulfill.server.ts`                               | `fulfillPremiumPayment`: exactly-once fulfilment.                                                                                               |
| `src/lib/billing/events.server.ts`                                | Event handler, relay and direct request handling.                                                                                               |
| `src/routes/api/public/webhooks/paystack-relay.ts`, `paystack.ts` | The two webhook routes.                                                                                                                         |

Tests: `tests/billing/*.test.ts`, run with `npx vitest run tests/billing`
(vitest is not a dependency; SokoSauti's tests run the same way). If the
Lovable Vite config gets in the way, run them with a minimal config that only
maps `@` to `src`.

## Deploy order and configuration

- SokoSauti's routing change must be live **before** this app creates its
  first Paystack plan; otherwise SokoSauti cannot place creators renewals.
- `PAYSTACK_SECRET_KEY` (same merchant as SokoSauti), `PAYSTACK_RELAY_SECRET`
  (same value as SokoSauti's), optional `PAYSTACK_ENABLED_CURRENCIES`.
  SokoSauti's `CREATORS_RELAY_URL` is
  `https://creators.sokosauti.com/api/public/webhooks/paystack-relay`.
- Apply `0010_premium_lifecycle.sql` immediately before publishing this app.
  Its launch call is the only backfill that trusts `profiles.is_premium`
  (`_include_flag_holders => true`); every later backfill (`ensure_premium_row`,
  0011) counts legacy grants only. From 0010 on, `protect_profile_sensitive_fields`
  runs as the caller, so a creator can no longer set those columns themselves.
- Between 0010 and 0011, a payment the old build records as a legacy grant
  for a creator who already has a lifecycle row extends that row by one
  month and is claimed in `payment_fulfillments` with source `legacy_window`.
  Apply `0011_premium_lifecycle_cleanup.sql` after the publish.
- Paystack redelivers for a limited time (about 72 hours). An outage of this
  app longer than that loses renewals that have no browser verify; nothing
  reconciles them yet.
