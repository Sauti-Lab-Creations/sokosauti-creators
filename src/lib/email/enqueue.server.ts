// Server-only: render a registered app email and enqueue it for one recipient.
// Mirrors the /lovable/email/transactional/send pipeline (suppression check,
// unsubscribe token, send log) for server-side triggers such as webhooks.
import * as React from "react";
import { render } from "@react-email/render";
import { TEMPLATES } from "@/lib/email-templates/registry";

const SENDER_DOMAIN = "notify.sokosauti.com";
const FROM_DOMAIN = "sokosauti.com";

function token(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function enqueueAppEmail(opts: {
  templateName: string;
  recipientEmail: string;
  idempotencyKey: string;
  templateData?: Record<string, unknown>;
  fromName: string;
  fromLocalPart: string;
}): Promise<{ ok: boolean; reason?: string }> {
  const { supabaseAdmin: supabase } = await import("@/integrations/supabase/client.server");
  const template = TEMPLATES[opts.templateName];
  if (!template) return { ok: false, reason: "template_not_found" };
  const email = opts.recipientEmail.toLowerCase();
  const messageId = crypto.randomUUID();
  const data = opts.templateData ?? {};

  const { data: suppressed, error: supErr } = await supabase
    .from("suppressed_emails").select("id").eq("email", email).maybeSingle();
  if (supErr) return { ok: false, reason: "suppression_check_failed" };
  if (suppressed) {
    await supabase.from("email_send_log").insert({
      message_id: messageId, template_name: opts.templateName, recipient_email: email, status: "suppressed",
    });
    return { ok: false, reason: "suppressed" };
  }

  const { data: existing } = await supabase
    .from("email_unsubscribe_tokens").select("token, used_at").eq("email", email).maybeSingle();
  let unsub: string;
  if (existing?.used_at) return { ok: false, reason: "suppressed" };
  if (existing) unsub = existing.token;
  else {
    await supabase.from("email_unsubscribe_tokens")
      .upsert({ token: token(), email }, { onConflict: "email", ignoreDuplicates: true });
    const { data: stored } = await supabase
      .from("email_unsubscribe_tokens").select("token").eq("email", email).maybeSingle();
    if (!stored) return { ok: false, reason: "token_failed" };
    unsub = stored.token;
  }

  const el = React.createElement(template.component, data);
  const html = await render(el);
  const text = await render(el, { plainText: true });
  const subject = typeof template.subject === "function" ? template.subject(data) : template.subject;

  await supabase.from("email_send_log").insert({
    message_id: messageId, template_name: opts.templateName, recipient_email: email, status: "pending",
  });
  const { error } = await supabase.rpc("enqueue_email", {
    queue_name: "transactional_emails",
    payload: {
      message_id: messageId,
      to: email,
      from: `${opts.fromName} <${opts.fromLocalPart}@${FROM_DOMAIN}>`,
      sender_domain: SENDER_DOMAIN,
      subject,
      html,
      text,
      purpose: "transactional",
      label: opts.templateName,
      idempotency_key: opts.idempotencyKey,
      unsubscribe_token: unsub,
      queued_at: new Date().toISOString(),
    },
  });
  if (error) {
    await supabase.from("email_send_log").insert({
      message_id: messageId, template_name: opts.templateName, recipient_email: email,
      status: "failed", error_message: "Failed to enqueue email",
    });
    return { ok: false, reason: "enqueue_failed" };
  }
  return { ok: true };
}
