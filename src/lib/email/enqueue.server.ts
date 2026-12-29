// Server-only adapter for the booking-request, payout-receipt and safety-report sends. Every send
// goes through SokoSauti's Resend account from @sokosauti.com (owner decision, 28 Oct 2026); the
// Lovable managed sender is gone (docs/migration/02-runbook.md P2.4). Without RESEND_API_KEY
// nothing is sent: the send is recorded as failed and the caller keeps its claim.
import { renderTemplateEmail } from "@/lib/email-templates/render";
import { TEMPLATES } from "@/lib/email-templates/registry";
import { recordEmailSend } from "@/lib/email/sendLog.server";
import { resendApiKey, sendViaResend, type ResendSendResult } from "@/lib/email/resend.server";

interface AppEmail {
  templateName: string;
  recipientEmail: string;
  idempotencyKey: string;
  templateData?: Record<string, unknown>;
  fromName: string;
  fromLocalPart: string;
}

type AppEmailResult = { ok: boolean; reason?: string };

export async function enqueueAppEmail(opts: AppEmail): Promise<AppEmailResult> {
  if (!TEMPLATES[opts.templateName]) return { ok: false, reason: "template_not_found" };
  const email = (TEMPLATES[opts.templateName].to || opts.recipientEmail).toLowerCase();
  const apiKey = resendApiKey();
  if (!apiKey) {
    console.error("[config] RESEND_API_KEY is not set: app email not sent");
    await recordEmailSend(opts.templateName, email, "failed", "not_configured");
    return { ok: false, reason: "not_configured" };
  }
  return sendWithResend(apiKey, email, opts);
}

async function sendWithResend(
  apiKey: string,
  email: string,
  opts: AppEmail,
): Promise<AppEmailResult> {
  let result: ResendSendResult;
  try {
    if (await isSuppressed(email)) {
      await recordEmailSend(opts.templateName, email, "suppressed");
      return { ok: false, reason: "suppressed" };
    }
    const content = await renderTemplateEmail(
      TEMPLATES[opts.templateName],
      opts.templateData ?? {},
    );
    result = await sendViaResend(
      apiKey,
      { from: `${opts.fromName} <${opts.fromLocalPart}@sokosauti.com>`, to: email, ...content },
      opts.idempotencyKey || crypto.randomUUID(),
    );
  } catch {
    result = { ok: false, code: "send_failed" };
  }
  if (result.ok) {
    await recordEmailSend(opts.templateName, email, "sent");
    return { ok: true };
  }
  const detail = result.name ? `${result.code} ${result.name}` : result.code;
  await recordEmailSend(opts.templateName, email, "failed", detail);
  console.error("App email send failed", { code: result.code, name: result.name });
  return { ok: false, reason: result.code };
}

// /api/public/resend-webhook copies Resend's bounces and complaints into suppressed_emails
// (src/lib/email/events.server.ts), so a known-bad address is skipped, and recorded as suppressed,
// before a send is attempted. A failed lookup sends anyway: Resend still blocks its own bounced
// and complained addresses.
async function isSuppressed(email: string): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("suppressed_emails")
      .select("id")
      .eq("email", email)
      .limit(1);
    if (error) console.error("Email suppression check failed", { code: error.code });
    return !!data?.length;
  } catch {
    console.error("Email suppression check failed");
    return false;
  }
}
