// Server-only compatibility adapter for existing booking and payout triggers.
// Delivery, retry, suppression, and unsubscribe handling belong to Lovable.
import { sendTemplateEmail } from '@/lib/email-templates/send-email';
import { TEMPLATES } from '@/lib/email-templates/registry';
import { recordEmailSend } from '@/lib/email/sendLog.server';

export async function enqueueAppEmail(opts: {
  templateName: string;
  recipientEmail: string;
  idempotencyKey: string;
  templateData?: Record<string, unknown>;
  fromName: string;
  fromLocalPart: string;
}): Promise<{ ok: boolean; reason?: string }> {
  if (!TEMPLATES[opts.templateName]) return { ok: false, reason: 'template_not_found' };
  const email = (TEMPLATES[opts.templateName].to || opts.recipientEmail).toLowerCase();
  try {
    const result = await sendTemplateEmail(opts.templateName, email, {
      templateData: opts.templateData,
      idempotencyKey: opts.idempotencyKey,
      from: { name: opts.fromName, localPart: opts.fromLocalPart },
    });
    await recordEmailSend(opts.templateName, email, result.sent ? 'sent' : 'suppressed');
    return result.sent ? { ok: true } : { ok: false, reason: 'suppressed' };
  } catch (error) {
    // Provider messages can contain recipient details: keep logs privacy-safe.
    const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code : 'send_failed';
    await recordEmailSend(opts.templateName, email, 'failed', code);
    console.error('App email send failed', { code });
    return { ok: false, reason: code };
  }
}
