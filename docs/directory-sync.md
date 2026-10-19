# Directory sync with SokoSauti

The creators app and the SokoSauti business app keep the SokoSauti creator directory
and creator collaborations in sync over three signed HTTP calls. Every call carries
`X-SokoSauti-Signature: sha256=<hex HMAC-SHA256(secret, raw body)>` and
`X-SokoSauti-Timestamp`, signed with `DIRECTORY_WEBHOOK_SECRET`, one secret held by both
apps.

| Call                                         | Sender → receiver                                                                                                   | Code here                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Listing push                                 | creators → SokoSauti `POST /api/public/creators/directory-listing`; every attempt is logged in `directory_sync_log` | `pushToDirectory`, `src/lib/directory.server.ts` |
| Collab relay (rate card, bookings, …)        | creators → SokoSauti `POST /api/public/creators/collab-relay`                                                       | `src/lib/collab.server.ts`                       |
| Lifecycle events (bookings, escrow, payouts) | SokoSauti (`pushCreatorEvent`, at its `CREATORS_APP_WEBHOOK_URL`) → creators `POST /api/public/directory-collab`    | `src/lib/directory-collab.server.ts`             |

## Configuration

- `DIRECTORY_WEBHOOK_SECRET`, the same value in both apps. The rules live in one module
  per app; here `src/lib/directory-webhook.server.ts`. Without it nothing is signed or
  accepted: the listing push is skipped (and logged in `directory_sync_log`), the relay
  call fails with `DIRECTORY_WEBHOOK_SECRET not configured`, and the lifecycle route
  answers 503 `not configured`.
- `SOKOSAUTI_SYNC_URL`, the SokoSauti web app's origin for both creators → SokoSauti
  calls (default `https://sokosauti.com`, the same origin as the payout calls; a blank
  value counts as unset). Both receivers are routes of the SokoSauti web app, so they
  ship with every SokoSauti publish.

## Retries

- Listing push: one try plus up to three retries (1 s, 3 s, 9 s) until SokoSauti
  answers 2xx. Each attempt is logged in `directory_sync_log`.
- Collab relay: up to three tries on 5xx, 429 and network errors (0.4 s, 0.8 s). Any
  other answer is final, including the relay's own 404s
  (`{"ok":false,"error":"booking_not_found"}` and the like).
