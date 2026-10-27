type SendStatus = 'sent' | 'suppressed' | 'failed';

/** Audit writes must never turn an accepted delivery into a failed send. */
export async function recordEmailSend(
  templateName: string,
  recipientEmail: string,
  status: SendStatus,
  errorMessage?: string,
): Promise<void> {
  try {
    const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
    const { error } = await supabaseAdmin.from('email_send_log').insert({
      template_name: templateName,
      recipient_email: recipientEmail,
      status,
      message_id: null,
      error_message: errorMessage ?? null,
    });
    if (error) console.error('Email audit write failed', { code: error.code });
  } catch {
    console.error('Email audit write failed');
  }
}