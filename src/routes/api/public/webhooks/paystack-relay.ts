import { createFileRoute } from "@tanstack/react-router";

// Paystack only allows ONE webhook URL per account. SokoSauti (sokosauti.com)
// owns that URL on the merchant account both apps share, decides which events
// belong to creators Premium (creators metadata or SSC-/ss_premium_ reference,
// a "SokoSauti Creators" plan, or a subscription on such a plan) and relays
// those here with the raw Paystack body. If this route answers non-2xx,
// SokoSauti answers 500 so Paystack redelivers; every step is idempotent.
//
// Authentication: X-Relay-Signature = 'sha256=' + HMAC-SHA256 over
// `${X-Relay-Timestamp}.${raw body}` with PAYSTACK_RELAY_SECRET (shared with
// sokosauti.com). Replay protection: the timestamp is part of the signed
// string and must be within 5 minutes of now. The handler then checks
// ownership again and ignores (200) anything that is not creators Premium.
// See docs/premium-lifecycle.md.

export const Route = createFileRoute("/api/public/webhooks/paystack-relay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleRelayRequest } = await import("@/lib/billing/events.server");
        return handleRelayRequest(request);
      },
    },
  },
});
