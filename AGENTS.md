# Project Architecture Rules

- SokoSauti brand identities live in `brand_identities`, while authorization roles remain in `user_roles`; this prevents profile edits from escalating account privileges.
- Cross-workspace brand authentication and inbox messages use timestamped HMAC-SHA256 server-to-server requests; secrets and remote passwords never enter browser storage.
- Synced message IDs live in `messages.external_id` with a unique partial index; this makes incoming retries idempotent while preserving local UUID message IDs.
- Creator payout accounts are managed only by SokoSauti (`POST /api/public/creators/payout`, X-Sync HMAC signing) via `src/lib/payout.server.ts`; this app never calls Paystack for payouts, never stores account numbers, and only displays the masked account SokoSauti returns.
- `payout.updated` webhooks overwrite payout fields on `collab_escrow_state` keyed by booking/campaign code, so repeated deliveries are idempotent.
- Creator emails for Paystack receipts go to SokoSauti via signed save/set_email; payout_email_sync stores the last accepted email so re-syncs happen only on change.
