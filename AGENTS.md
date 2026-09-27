# Project Architecture Rules

- SokoSauti brand identities live in `brand_identities`, while authorization roles remain in `user_roles`; this prevents profile edits from escalating account privileges.
- Cross-workspace brand authentication and inbox messages use timestamped HMAC-SHA256 server-to-server requests; secrets and remote passwords never enter browser storage.
- Synced message IDs live in `messages.external_id` with a unique partial index; this makes incoming retries idempotent while preserving local UUID message IDs.
