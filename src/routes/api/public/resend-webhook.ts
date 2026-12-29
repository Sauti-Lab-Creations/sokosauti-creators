import { createFileRoute } from "@tanstack/react-router";

// Resend's webhook for the app's own sends (docs/migration/02-runbook.md P2.4): a bounce or a spam
// complaint puts the address in suppressed_emails and a row in email_send_log, which is what
// Lovable's /lovable/email/events did before the migration. Each delivery is signed the Standard
// Webhooks way (svix-id, svix-timestamp, svix-signature) with RESEND_WEBHOOK_SECRET; the rules and
// the answers are in src/lib/email/resendWebhook.server.ts.

export const Route = createFileRoute("/api/public/resend-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleResendWebhook } = await import("@/lib/email/resendWebhook.server");
        return handleResendWebhook(request);
      },
    },
  },
});
