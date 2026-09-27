# SokoSauti Brand Sign-in and Inbox Sync

## Goal
Allow SokoSauti.com brand users to sign in here with their existing brand credentials, use normal free-account features, upgrade normally, and share chat messages securely in both directions with the SokoSauti.com Inbox.

## What will change
1. **Unified sign-in**
   - Replace the email-only sign-in label with “Creator Username / Brand Username”.
   - Authenticate creator email/username on the server first, then securely try SokoSauti.com brand authentication when no creator account matches.
   - Create or refresh a local linked brand account without storing the SokoSauti.com password.
   - Start a normal local session after successful external authentication.

2. **Brand identity and access rules**
   - Add a protected brand identity record keyed by the SokoSauti brand user ID.
   - Add `brand` to the separate account-role system and assign it only from trusted server code.
   - Keep brand usernames read-only here and enforce username uniqueness against all creator accounts.
   - Keep Premium tied to the existing paid Premium subscription flow; brand accounts receive no automatic Premium access.

3. **Two-way inbox synchronization**
   - Sign every outgoing request with the shared secret, timestamp, and HMAC-SHA256 signature.
   - Forward messages from brand conversations to SokoSauti.com, retrying network/server failures up to three times and skipping messages received from SokoSauti.com.
   - Add `POST /api/public/sokosauti/messages` for signed incoming brand replies.
   - Verify the five-minute timestamp window and signature before processing.
   - Confirm the linked brand belongs to the conversation, insert each external message once, and let the existing live chat update immediately.

4. **Security and data integrity**
   - Keep participant-only chat access unchanged.
   - Store external message IDs with a unique database constraint for replay-safe deduplication.
   - Never expose the shared secret, brand password, or personal data through public responses.
   - Protect brand-owned usernames at both the save-function and database levels.

5. **Verification**
   - Validate creator sign-in remains intact.
   - Validate invalid brand credentials fail safely.
   - Validate inbound duplicate messages do not duplicate in chat.
   - Validate message sync signatures, membership checks, realtime display, and production build health.

## Technical details
- Use TanStack server functions for sign-in and outgoing sync.
- Use a TanStack public server route for incoming messages.
- Use Lovable Cloud Auth for the resulting local session and RLS for all user-facing reads.
- Use a new additive migration with explicit grants, RLS, role updates, dedupe indexes, and brand-handle protection.
- `SOKOSAUTI_SYNC_SECRET` is stored securely; `SOKOSAUTI_SYNC_URL` is set to `https://sokosauti.com`.
