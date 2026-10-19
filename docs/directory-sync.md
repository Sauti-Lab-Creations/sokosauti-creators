# Directory sync with SokoSauti

The creators app and the SokoSauti business app keep the SokoSauti creator directory
and creator collaborations in sync over three signed HTTP calls. Every call carries
`X-SokoSauti-Signature: sha256=<hex HMAC-SHA256(secret, raw body)>` and
`X-SokoSauti-Timestamp`, signed with one secret shared by both apps.

| Call                                         | Sender → receiver                                                                                                                                                                                                                            | Code here                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Listing push                                 | creators → SokoSauti web app route `POST /api/public/creators/directory-listing`; fallback: edge function `sync-creator-listing`, at `DIRECTORY_WEBHOOK_URL` (or `MARKETPLACE_WEBHOOK_URL`); every attempt is logged in `directory_sync_log` | `pushToDirectory`, `src/lib/directory.server.ts`              |
| Collab relay (rate card, bookings, …)        | creators → SokoSauti web app route `POST /api/public/creators/collab-relay`; fallbacks: edge function `directory-collab-relay`, then its old name `marketplace-collab-relay`                                                                 | `src/lib/collab.server.ts`                                    |
| Lifecycle events (bookings, escrow, payouts) | SokoSauti (`pushCreatorEvent`, at its `CREATORS_APP_WEBHOOK_URL`) → creators `/api/public/directory-collab` (old path `/api/public/marketplace-collab`)                                                                                      | `src/lib/directory-collab.server.ts`, both route files run it |

## Web app routes first, edge functions as fallbacks

SokoSauti's edge functions are deployed separately from its web app, so they can run
older code than the app or not exist at all. Both creators → SokoSauti calls therefore
go to routes of the SokoSauti web app (its worker), which ship with every SokoSauti
publish, at `SOKOSAUTI_SYNC_URL` (default `https://sokosauti.com`; the same origin as the
payout calls). The routes take the same request, signature and secret as the edge
functions and answer the same way.

The next URL in order gets the same signed request (same body, signature and timestamp)
only when nothing is served at the previous one: a 404 without a JSON body carrying a
boolean `ok` (the web app's HTML not-found page, Supabase's `{"code":"NOT_FOUND",…}`
or plain text; `isMissingEndpoint` in `src/lib/directory-webhook.server.ts`). Any other
answer is final, including the relay's own 404s (`{"ok":false,"error":"booking_not_found"}`
and the like), errors such as 401 or 500, and network errors.

- Listing push: the web app route, then `DIRECTORY_WEBHOOK_URL` (or
  `MARKETPLACE_WEBHOOK_URL`) when set. Without either, the route alone is used; a push
  is skipped only when the secret is missing. The fallback happens inside one attempt,
  which logs the answer that counted; each of the retries (1 s, 3 s, 9 s) starts again at
  the route.
- Collab relay: the web app route, then `directory-collab-relay`, then
  `marketplace-collab-relay`. Its retries (5xx, 429, network errors) also start again at
  the route.

## Renaming "marketplace" to "directory"

The identifiers are being renamed without ever breaking the live sync, in three stages.
The secret rules live in one module per app; here `src/lib/directory-webhook.server.ts`.

**Stage 1 (shipped).** Both names work. Inbound requests are accepted when the
signature matches `DIRECTORY_WEBHOOK_SECRET` or `MARKETPLACE_WEBHOOK_SECRET` (whichever
are set); with neither set, the lifecycle route answers 503 as before.

**Stage 2 (current).** Both apps hold `DIRECTORY_WEBHOOK_SECRET` and the old secrets are
deleted, so the old names are only a fallback:

- Outbound requests are signed with `DIRECTORY_WEBHOOK_SECRET`, otherwise
  `MARKETPLACE_WEBHOOK_SECRET` (`signingSecret`).
- The listing push falls back to `DIRECTORY_WEBHOOK_URL`, otherwise `MARKETPLACE_WEBHOOK_URL`.
- After the web app route, the relay's edge function is called as `directory-collab-relay`;
  only when nothing is served there is the same signed request sent to
  `marketplace-collab-relay`.
- `marketplace_sync_log` is a view over `directory_sync_log`
  (`drizzle/migrations/0012_directory_sync_log.sql`), so a previous build's writes
  still land. Apply 0012 before publishing the build that writes `directory_sync_log`.

**Stage 3.** Remove the old names: `MARKETPLACE_WEBHOOK_SECRET`, `MARKETPLACE_WEBHOOK_URL`,
the `/api/public/marketplace-collab` alias, the `marketplace-collab-relay` fallback and
function, and the `marketplace_sync_log` view.
