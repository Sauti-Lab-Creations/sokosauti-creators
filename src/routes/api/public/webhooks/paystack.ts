import { createFileRoute } from "@tanstack/react-router";

// Direct Paystack webhook (HMAC-SHA512 over the raw body with
// PAYSTACK_SECRET_KEY). Paystack allows one webhook URL per account and
// SokoSauti owns it, so today events arrive through the relay route instead;
// this route runs the same handler should Paystack ever post here.
// See docs/premium-lifecycle.md.

export const Route = createFileRoute("/api/public/webhooks/paystack")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleDirectWebhookRequest } = await import("@/lib/billing/events.server");
        return handleDirectWebhookRequest(request);
      },
    },
  },
});
