# Directory sync with SokoSauti

The creators app and the SokoSauti business app keep the SokoSauti creator directory
and creator collaborations in sync over three signed HTTP calls. Every call carries
`X-SokoSauti-Signature: sha256=<hex HMAC-SHA256(secret, raw body)>` and
`X-SokoSauti-Timestamp`, signed with one secret shared by both apps.

| Call                                         | Sender → receiver                                                                                                                                                     | Code here                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Listing push                                 | creators → SokoSauti edge function `sync-creator-listing`, at `DIRECTORY_WEBHOOK_URL` (or `MARKETPLACE_WEBHOOK_URL`); every attempt is logged in `directory_sync_log` | `pushToDirectory`, `src/lib/directory.server.ts`              |
| Collab relay (rate card, bookings, …)        | creators → SokoSauti edge function `directory-collab-relay` (old name `marketplace-collab-relay`)                                                                     | `src/lib/collab.server.ts`                                    |
| Lifecycle events (bookings, escrow, payouts) | SokoSauti (`pushCreatorEvent`, at its `CREATORS_APP_WEBHOOK_URL`) → creators `/api/public/directory-collab` (old path `/api/public/marketplace-collab`)               | `src/lib/directory-collab.server.ts`, both route files run it |

## Renaming "marketplace" to "directory"

The identifiers are being renamed without ever breaking the live sync, in three stages.
The secret rules live in one module per app; here `src/lib/directory-webhook.server.ts`.

**Stage 1 (current).** `DIRECTORY_WEBHOOK_SECRET` is the same shared secret under its
new name (same value as `MARKETPLACE_WEBHOOK_SECRET`). Nothing old is removed. The new
build works with the old secret, the new one or both, whichever build the other app
runs; the previous build keeps working while the old secret stays set:

- Inbound requests are accepted when the signature matches `DIRECTORY_WEBHOOK_SECRET`
  or `MARKETPLACE_WEBHOOK_SECRET` (whichever are set). With neither set, the
  lifecycle route answers 503 as before.
- Outbound requests are signed with `MARKETPLACE_WEBHOOK_SECRET` when it is set,
  otherwise `DIRECTORY_WEBHOOK_SECRET`.
- The listing push goes to `DIRECTORY_WEBHOOK_URL`, otherwise `MARKETPLACE_WEBHOOK_URL`.
- The relay is called as `directory-collab-relay`; only when the platform answers 404
  without a relay JSON body (no boolean `ok`: `{"code":"NOT_FOUND",…}` or plain text) is
  the same signed request sent once to `marketplace-collab-relay`. The relay's own 404s
  (`{"ok":false,"error":"booking_not_found"}` and the like) are returned as before.
- `marketplace_sync_log` is a view over `directory_sync_log`
  (`drizzle/migrations/0012_directory_sync_log.sql`), so the previous build's writes
  still land. Apply 0012 before publishing the build that writes `directory_sync_log`.

**Stage 2.** Once both apps hold `DIRECTORY_WEBHOOK_SECRET` (same value as the old
secret), outbound requests prefer it (`signingSecret`).

**Stage 3.** Remove the old names: `MARKETPLACE_WEBHOOK_SECRET`, `MARKETPLACE_WEBHOOK_URL`,
the `/api/public/marketplace-collab` alias, the relay fallback, the
`marketplace-collab-relay` function and the `marketplace_sync_log` view.
