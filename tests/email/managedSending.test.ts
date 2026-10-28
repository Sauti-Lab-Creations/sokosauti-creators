import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  send: vi.fn(), insert: vi.fn(), upsert: vi.fn(), from: vi.fn(),
}));
vi.mock('@lovable.dev/email-js', async (original) => {
  const actual = await original<typeof import('@lovable.dev/email-js')>();
  return { ...actual, sendLovableEmail: fake.send };
});
vi.mock('../../src/integrations/supabase/client.server', () => ({
  supabaseAdmin: { from: fake.from },
}));

import { EmailAPIError } from '@lovable.dev/email-js';
import { enqueueAppEmail } from '../../src/lib/email/enqueue.server';
import { recordEmailOutcome } from '../../src/lib/email/events.server';

const opts = {
  templateName: 'booking-request', recipientEmail: 'Creator@example.test',
  idempotencyKey: 'booking-request-booking1', fromName: 'SokoSauti Bookings', fromLocalPart: 'bookings',
  templateData: { name: 'Creator', brandName: 'Brand' },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('LOVABLE_API_KEY', 'local-test-key');
  // These tests cover the Lovable path: never reach Resend with a key from the shell.
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("unexpected network call");
    }),
  );
  vi.stubGlobal('crypto', webcrypto);
  fake.send.mockResolvedValue({ success: true });
  fake.insert.mockResolvedValue({ error: null });
  fake.upsert.mockResolvedValue({ error: null });
  fake.from.mockReturnValue({ insert: fake.insert, upsert: fake.upsert });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('managed email compatibility', () => {
  it('preserves the booking sender and event dedupe key using the linked sender domain', async () => {
    await expect(enqueueAppEmail(opts)).resolves.toEqual({ ok: true });
    expect(fake.send).toHaveBeenCalledWith(expect.objectContaining({
      to: 'creator@example.test',
      from: { name: 'SokoSauti Bookings', address: 'bookings@creators.sokosauti.com' },
      sender_domain: 'notification.creators.sokosauti.com',
      idempotency_key: 'booking-request-booking1', purpose: 'transactional',
    }), expect.objectContaining({ apiKey: 'local-test-key' }));
    expect(fake.insert).toHaveBeenCalledWith(expect.objectContaining({ status: 'sent', message_id: null }));
    expect(fake.from).toHaveBeenCalledTimes(1);
    expect(fake.from).toHaveBeenCalledWith('email_send_log');
  });
  it('treats managed suppression as terminal for existing receipt claims', async () => {
    fake.send.mockRejectedValue(new EmailAPIError(403, 'Suppressed', null, 'recipient_suppressed'));
    await expect(enqueueAppEmail(opts)).resolves.toEqual({ ok: false, reason: 'suppressed' });
    expect(fake.insert).toHaveBeenCalledWith(expect.objectContaining({ status: 'suppressed' }));
  });
  it('allows receipt claims to be released when delivery fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.send.mockRejectedValue(new EmailAPIError(403, 'Blocked', null, 'domain_not_verified'));
    await expect(enqueueAppEmail(opts)).resolves.toEqual({ ok: false, reason: 'domain_not_verified' });
    expect(fake.insert).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed', error_message: 'domain_not_verified' }));
    vi.restoreAllMocks();
  });
  it('does not report an accepted send as failed when its audit write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.insert.mockResolvedValue({ error: { code: 'audit_failure' } });
    await expect(enqueueAppEmail(opts)).resolves.toEqual({ ok: true });
    vi.restoreAllMocks();
  });
});

describe('retained email outcome history', () => {
  const event = {
    event_id: 'bounce-event-1', run_id: 'run1', project_id: 'test', environment: 'dev' as const,
    type: 'email.bounced' as const, timestamp: '2026-10-27T22:00:00Z', version: '1',
    data: { event: 'email.bounced' as const, recipient: 'Creator@example.test', message_id: 'message1' },
  };
  it('retains exact bounce strings and dedupes retries by event ID', async () => {
    await recordEmailOutcome(event);
    await recordEmailOutcome(event);
    expect(fake.upsert.mock.calls[0][0]).toEqual({ email: 'creator@example.test', reason: 'bounce', metadata: null });
    const firstLog = fake.upsert.mock.calls[1][0];
    expect(firstLog).toMatchObject({ status: 'bounced', template_name: 'system', metadata: null });
    expect(fake.upsert.mock.calls[3][0].id).toBe(firstLog.id);
    expect(fake.upsert.mock.calls[1][1]).toEqual({ onConflict: 'id', ignoreDuplicates: true });
  });
  it('throws on audit failure so signed event delivery retries', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.upsert.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { code: 'write_failed' } });
    await expect(recordEmailOutcome(event)).rejects.toThrow('Email outcome audit failed');
    vi.restoreAllMocks();
  });
});