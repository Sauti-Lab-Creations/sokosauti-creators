// Server-only adapter for the booking-request and payout-receipt triggers.
// With RESEND_API_KEY set they go through SokoSauti's Resend account from
// @sokosauti.com (owner decision, 28 Oct 2026). Otherwise they go through the
// Lovable managed sender, which owns delivery, retry, suppression and unsubscribes.
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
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
  const resendKey = resendApiKey();
  if (resendKey) return sendWithResend(resendKey, email, opts);
  try {
    const result = await sendTemplateEmail(opts.templateName, email, {
      templateData: opts.templateData,
      idempotencyKey: opts.idempotencyKey,
      from: { name: opts.fromName, localPart: opts.fromLocalPart },
    });
    await recordEmailSend(opts.templateName, email, result.sent ? "sent" : "suppressed");
    return result.sent ? { ok: true } : { ok: false, reason: "suppressed" };
  } catch (error) {
    // Provider messages can contain recipient details: keep logs privacy-safe.
    const code =
      error && typeof error === "object" && "code" in error && typeof error.code === "string"
        ? error.code
        : "send_failed";
    await recordEmailSend(opts.templateName, email, "failed", code);
    console.error("App email send failed", { code });
    return { ok: false, reason: code };
  }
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

// Resend never sees the Lovable sender's bounces, complaints and unsubscribes;
// /lovable/email/events copies them into suppressed_emails. A failed lookup
// sends anyway: Resend still blocks its own bounced and complained addresses.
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
