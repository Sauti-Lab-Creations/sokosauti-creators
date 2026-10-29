# Project Architecture Rules

- SokoSauti brand identities live in `brand_identities`, while authorization roles remain in `user_roles`; this prevents profile edits from escalating account privileges.
- Cross-workspace brand authentication and inbox messages use timestamped HMAC-SHA256 server-to-server requests; secrets and remote passwords never enter browser storage.
- Synced message IDs live in `messages.external_id` with a unique partial index; this makes incoming retries idempotent while preserving local UUID message IDs.
- Creator payout accounts are managed only by SokoSauti (`POST /api/public/creators/payout`, X-Sync HMAC signing) via `src/lib/payout.server.ts`; this app never calls Paystack for payouts, never stores account numbers, and only displays the masked account SokoSauti returns.
- `payout.updated` webhooks overwrite payout fields on `collab_escrow_state` keyed by booking/campaign code, so repeated deliveries are idempotent.
- SokoSauti lifecycle pushes (`/api/public/directory-collab`) carry `influencer_id` = this app's user id (SokoSauti `influencers.external_id`); an id that matches no profile is stored unscoped and emails nobody. The booking-request email goes out once per booking, from whichever of the push handler (`src/lib/directory-collab.server.ts`) or the booking-invites poller first inserts the `booking_invite_emails` row, so change both paths together (a send without the claim, or a claim released on failure in one path only, breaks exactly-once).
- Creator emails for Paystack receipts go to SokoSauti via signed save/set_email; payout_email_sync stores the last accepted email so re-syncs happen only on change.

## Collabs and social handles

- Collabs are SokoSauti-feed only (owner decision, 25 Oct 2026): the rate card has four formats (photo, reel, video, post), there is no Story deliverable and no post-links step, and Instagram/TikTok are gone from the app. The model ignores an old `story` breakdown key or `link_requirements`; the SokoSauti relay answers `links.list` with an empty list and `link.submit` with 410.
- Profiles keep only the X handle and follower count. Drizzle `0014` drops the Instagram/TikTok profile columns; it is applied by hand only after the build that no longer reads them is published.
- `src/lib/moderation.ts` (blocks moving deals off-platform) and `usePaystackCheckout` (in-app browser detection) name Instagram/TikTok on purpose. Chat Stories (`StoryRail`, `stories`) are a separate feature and stay.

## Payments

- Paystack is the only payment rail (owner decision, 28 Oct 2026): the legacy payment rail and its sign-in were removed. `/auth` offers Google and email only, `/billing` shows only the Paystack plans, and collab money is fiat only (`amount`, `creator_payout`, `platform_fee` in the escrow's own currency).
- Collab pushes carry only fiat money fields: `amount` with `currency` on `booking.created`, `amount_minor` with `currency` on `payout.updated` (the only source of the paid payout amount and of the payout-receipt email), and `amount_usd`, `creator_payout_usd`/`_kes`, `platform_fee_usd`, `currency` and `funding_method` on the escrow events. The receiver (`src/lib/directory-collab.server.ts`) stores the keys in its schema and keeps the whole body in `raw`, where `src/lib/collab/model.ts` reads the escrow fields back; any other key stays in `raw` only and changes no stage or amount. Drizzle `0015` dropped the legacy rail's table, columns and functions; it was applied by hand on 28 Oct 2026, after the build that no longer wrote them was published, and `src/integrations/supabase/types.ts` matches the live schema.

## Publishing

- Authentication emails use the scaffolded Lovable SDK handler; app emails use the managed template helper through a compatibility adapter preserving feature sender identities and dedupe keys. Retained email tables are audit-only, never send gates (except `suppressed_emails` on the Resend path below), and event IDs deterministically dedupe outcome logs.
- Booking-request and payout-receipt emails go through Resend from `bookings@sokosauti.com` / `payouts@sokosauti.com` when `RESEND_API_KEY` is set (read with the literal key in `src/lib/email/resend.server.ts`; a dynamic lookup is empty on the worker), otherwise through the Lovable sender. Auth emails (sign-up, password reset) stay on the Lovable hook. Owner decision, 28 Oct 2026: these emails keep their sokosauti.com senders, verified in the Resend account SokoSauti already uses, rather than the managed `creators.sokosauti.com` sender. Resend sees none of Lovable's suppressions, so that path skips an address in `suppressed_emails` and logs it `suppressed`; it sends with the caller's dedupe key as `Idempotency-Key` and retries a 429 (not a spent quota), a 5xx, a timeout or a network error up to twice with the same key and body, all within 6 s (SokoSauti's booking push waits 8 s). Resend answers a repeated key from its first result for 24 hours, so a retry never sends twice; the booking claim is kept on failure, so nothing else retries a booking email.

- Lovable publishes its own copy of `main`, not GitHub directly. Before publishing a merged change, ask the Lovable agent for `git log -1` and confirm it shows the merge commit. The project moved to another Lovable workspace on 22 Oct 2026, and GitHub merges stopped arriving after that, so publishing without this check can ship an older build.

## Child safety and reports

- `/child-safety` is the Google Play "Safety standards URL". Keep it public, in `APP_PATHS` and in the sitemap, and keep every in-app path it names true (tests/safety/childSafetyPage.test.tsx).
- Every post, video, comment, profile, story and chat has a Report entry (`ReportSheet`); Account settings has "Report a safety concern". New user-generated content needs one too.
- Reports go to `content_reports` (migration 0017, service_role only) through `submitReport`, and the safety inbox (`SAFETY_REPORTS_INBOX` = `SAFETY_EMAIL`, support@sokosauti.com) gets an email. Moderators (admin or moderator role) act on them at `/admin/reports`.
- Evidence is copied into the private `safety-evidence` bucket when a report is made (`evidence_copies`, migration 0018); the moderator page shows it through 5-minute signed links. Remove and suspend take the public originals out of `creator-media`; dismiss deletes the copies. Every moderator action goes through `record_report_action` and is kept in `history`.
- A suspension bans sign-in, ends sessions, clears the profile, removes posts, stories and comments, queues the account's files, removes the SokoSauti listing and stops Premium billing. The 0018 triggers refuse a suspended account's new posts, stories, comments, messages (the SokoSauti relay too) and profile edits. Suspended accounts are left out of profile lookups, search and directory payloads.
