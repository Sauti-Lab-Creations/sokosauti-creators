import type { EmailWebhookEvent } from '@lovable.dev/email-js';

const outcomes = {
  'email.bounced': { reason: 'bounce', status: 'bounced', message: 'Permanent bounce — email address is invalid or rejected' },
  'email.complaint': { reason: 'complaint', status: 'complained', message: 'Spam complaint — recipient marked email as spam' },
  'email.unsubscribed': { reason: 'unsubscribe', status: 'suppressed', message: 'Recipient unsubscribed' },
} as const;

type OutcomeEvent = EmailWebhookEvent<keyof typeof outcomes>;

/** Lovable gates its own sends; the Resend path in enqueue.server.ts reads suppressed_emails. */
export async function recordEmailOutcome(event: OutcomeEvent): Promise<void> {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const outcome = outcomes[event.type];
  const email = event.data.recipient.toLowerCase();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(event.event_id));
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
  const { error: suppressionError } = await supabaseAdmin.from('suppressed_emails').upsert({
    email, reason: outcome.reason, metadata: null,
  }, { onConflict: 'email' });
  if (suppressionError) {
    console.error('Email outcome write failed', { code: suppressionError.code, event_id: event.event_id });
    throw new Error('Email outcome write failed');
  }
  const { error: logError } = await supabaseAdmin.from('email_send_log').upsert({
    id, message_id: event.data.message_id ?? null,
    template_name: 'system', recipient_email: email, status: outcome.status,
    error_message: outcome.message, metadata: null,
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (logError) {
    console.error('Email outcome audit failed', { code: logError.code, event_id: event.event_id });
    throw new Error('Email outcome audit failed');
  }
}