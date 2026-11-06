// Bounces and spam complaints Resend reports for the app's own sends, recorded by
// /api/public/resend-webhook (docs/migration/02-runbook.md P2.4). Lovable's /lovable/email/events
// wrote the same two tables before the migration; the Resend path in enqueue.server.ts reads
// suppressed_emails before every send.

/** The Resend webhook events this app acts on (the rest are acknowledged and ignored). */
export type ResendOutcomeEvent = {
  type: "email.bounced" | "email.complained";
  data: {
    email_id?: string;
    to?: string[] | string;
    bounce?: { type?: string; subType?: string; message?: string };
  };
};

const outcomes = {
  "email.bounced": {
    reason: "bounce",
    status: "bounced",
    message: "Permanent bounce — email address is invalid or rejected",
  },
  "email.complained": {
    reason: "complaint",
    status: "complained",
    message: "Spam complaint — recipient marked email as spam",
  },
} as const;

const TRANSIENT_MESSAGE = "Transient bounce — mailbox temporarily unavailable; not suppressed";

export function isResendOutcomeEvent(value: unknown): value is ResendOutcomeEvent {
  if (!value || typeof value !== "object") return false;
  const { type, data } = value as { type?: unknown; data?: unknown };
  return (
    // Own keys only: `in` would also pass inherited names such as "toString".
    typeof type === "string" && Object.hasOwn(outcomes, type) && !!data && typeof data === "object"
  );
}

/** The addresses an event is about, lower-cased and without a display name. */
function recipientsOf(event: ResendOutcomeEvent): string[] {
  const raw = Array.isArray(event.data.to) ? event.data.to : [event.data.to];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const address = (/<([^>]+)>\s*$/.exec(entry)?.[1] ?? entry).trim().toLowerCase();
    if (address.includes("@") && !out.includes(address)) out.push(address);
  }
  return out;
}

/** One audit row per event and address: Resend's redelivery of the same event writes nothing new. */
async function outcomeLogId(eventId: string, email: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${eventId}:${email}`),
  );
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Puts a bounced or complaining address in suppressed_emails and the event in email_send_log.
 * A transient bounce (a full mailbox, greylisting) is logged but never suppressed. Throws on a
 * failed write so the webhook answers 500 and Resend delivers the event again.
 */
export async function recordEmailOutcome(event: ResendOutcomeEvent, eventId: string): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const outcome = outcomes[event.type];
  const transient =
    event.type === "email.bounced" && event.data.bounce?.type?.toLowerCase() === "transient";
  for (const email of recipientsOf(event)) {
    if (!transient) {
      const { error: suppressionError } = await supabaseAdmin
        .from("suppressed_emails")
        .upsert({ email, reason: outcome.reason, metadata: null }, { onConflict: "email" });
      if (suppressionError) {
        console.error("Email outcome write failed", { code: suppressionError.code, event_id: eventId });
        throw new Error("Email outcome write failed");
      }
    }
    const { error: logError } = await supabaseAdmin.from("email_send_log").upsert(
      {
        id: await outcomeLogId(eventId, email),
        message_id: event.data.email_id ?? null,
        template_name: "system",
        recipient_email: email,
        status: outcome.status,
        error_message: transient ? TRANSIENT_MESSAGE : outcome.message,
        metadata: null,
      },
      { onConflict: "id", ignoreDuplicates: true },
    );
    if (logError) {
      console.error("Email outcome audit failed", { code: logError.code, event_id: eventId });
      throw new Error("Email outcome audit failed");
    }
  }
}
