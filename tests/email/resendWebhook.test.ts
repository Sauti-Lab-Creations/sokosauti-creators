import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /api/public/resend-webhook (docs/migration/02-runbook.md P2.4): Resend's bounces and complaints
// go into suppressed_emails and email_send_log, as Lovable's /lovable/email/events wrote them;
// every delivery is checked against RESEND_WEBHOOK_SECRET the Standard Webhooks (Svix) way.

const fake = vi.hoisted(() => ({ upsert: vi.fn(), from: vi.fn() }));
vi.mock("../../src/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: fake.from },
}));

import {
  handleResendWebhook,
  verifyResendSignature,
} from "../../src/lib/email/resendWebhook.server";

const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256);
const OTHER_KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 53 + 7) % 256);
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const SECRET = `whsec_${b64(KEY)}`;
const URL = "https://creators.sokosauti.com/api/public/resend-webhook";
const NOW_S = 1_800_000_000;

async function sign(id: string, ts: string, body: string, key = KEY): Promise<string> {
  const k = await webcrypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await webcrypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${id}.${ts}.${body}`));
  return `v1,${b64(new Uint8Array(sig))}`;
}

/** A signed delivery, as Svix sends it, with any header replaced. */
async function delivery(
  body: string,
  id = "msg_1",
  override: Record<string, string | null> = {},
): Promise<Request> {
  const ts = String(NOW_S);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "svix-id": id,
    "svix-timestamp": ts,
    "svix-signature": await sign(id, ts, body),
  };
  for (const [name, value] of Object.entries(override)) {
    if (value === null) delete headers[name];
    else headers[name] = value;
  }
  return new Request(URL, { method: "POST", headers, body });
}

const bounce = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "email.bounced",
    created_at: "2027-01-15T10:00:00.000Z",
    data: {
      created_at: "2027-01-15T09:59:59+00:00",
      email_id: "message1",
      from: "SokoSauti Bookings <bookings@sokosauti.com>",
      to: ["Creator@example.test"],
      subject: "New booking request",
      bounce: { message: "The recipient's email address does not exist.", type: "Permanent", subType: "General" },
      ...extra,
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW_S * 1000);
  vi.stubEnv("RESEND_WEBHOOK_SECRET", SECRET);
  vi.stubGlobal("crypto", webcrypto);
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.upsert.mockResolvedValue({ error: null });
  fake.from.mockReturnValue({ upsert: fake.upsert });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Resend webhook: bounces and complaints", () => {
  it("suppresses a bounced address and keeps one audit row per event, however often it is delivered", async () => {
    const body = bounce();
    const first = await handleResendWebhook(await delivery(body));
    expect(first.status).toBe(200);
    await expect(first.json()).resolves.toEqual({ ok: true });
    expect(fake.from.mock.calls).toEqual([["suppressed_emails"], ["email_send_log"]]);
    expect(fake.upsert.mock.calls[0]).toEqual([
      { email: "creator@example.test", reason: "bounce", metadata: null },
      { onConflict: "email" },
    ]);
    const [log, logOptions] = fake.upsert.mock.calls[1]!;
    expect(log).toMatchObject({
      message_id: "message1",
      template_name: "system",
      recipient_email: "creator@example.test",
      status: "bounced",
      error_message: "Permanent bounce — email address is invalid or rejected",
      metadata: null,
    });
    expect(log.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(logOptions).toEqual({ onConflict: "id", ignoreDuplicates: true });
    // Svix redelivers with the same svix-id: the same row, so ignoreDuplicates keeps the first.
    const again = await handleResendWebhook(await delivery(body));
    expect(again.status).toBe(200);
    expect(fake.upsert.mock.calls[3]![0].id).toBe(log.id);
    // Another event about the same address gets its own row.
    await handleResendWebhook(await delivery(body, "msg_2"));
    expect(fake.upsert.mock.calls[5]![0].id).not.toBe(log.id);
  });

  it("records a spam complaint as a complaint", async () => {
    const body = JSON.stringify({
      type: "email.complained",
      data: { email_id: "message2", to: ["creator@example.test"] },
    });
    const res = await handleResendWebhook(await delivery(body));
    expect(res.status).toBe(200);
    expect(fake.upsert.mock.calls[0]![0]).toEqual({
      email: "creator@example.test",
      reason: "complaint",
      metadata: null,
    });
    expect(fake.upsert.mock.calls[1]![0]).toMatchObject({
      status: "complained",
      error_message: "Spam complaint — recipient marked email as spam",
    });
  });

  it("logs a transient bounce (a full mailbox) without suppressing the address", async () => {
    const body = bounce({ bounce: { type: "Transient", subType: "MailboxFull", message: "Mailbox full" } });
    const res = await handleResendWebhook(await delivery(body));
    expect(res.status).toBe(200);
    expect(fake.from.mock.calls).toEqual([["email_send_log"]]);
    expect(fake.upsert.mock.calls[0]![0]).toMatchObject({
      status: "bounced",
      error_message: expect.stringMatching(/^Transient bounce/),
    });
  });

  it("takes the address out of a display-name form and lower-cases it", async () => {
    const body = bounce({ to: "Amina <Amina@Example.test>" });
    await handleResendWebhook(await delivery(body));
    expect(fake.upsert.mock.calls[0]![0].email).toBe("amina@example.test");
  });

  it("acknowledges every other event without writing anything", async () => {
    for (const type of ["email.sent", "email.delivered", "email.delivery_delayed", "email.opened", "email.clicked", "email.failed"]) {
      const body = JSON.stringify({ type, data: { email_id: "m", to: ["creator@example.test"] } });
      const res = await handleResendWebhook(await delivery(body));
      expect(res.status, type).toBe(200);
      await expect(res.json()).resolves.toEqual({ ok: true, ignored: true });
    }
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("ignores a signed event named after an inherited property, writing nothing", async () => {
    for (const type of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"]) {
      const body = JSON.stringify({ type, data: { to: ["a@b.c"] } });
      const res = await handleResendWebhook(await delivery(body));
      expect(res.status, type).toBe(200);
      await expect(res.json()).resolves.toEqual({ ok: true, ignored: true });
    }
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("answers 500 when a write fails, so Resend delivers the event again", async () => {
    fake.upsert.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { code: "57014" } });
    const res = await handleResendWebhook(await delivery(bounce()));
    expect(res.status).toBe(500);
    fake.upsert.mockResolvedValueOnce({ error: { code: "42501" } });
    expect((await handleResendWebhook(await delivery(bounce()))).status).toBe(500);
  });

  it("refuses a body that is not JSON once the signature is good", async () => {
    const res = await handleResendWebhook(await delivery("not json"));
    expect(res.status).toBe(400);
    expect(fake.from).not.toHaveBeenCalled();
  });
});

describe("Resend webhook: the signature", () => {
  it("refuses a delivery signed with another secret, a changed body or a missing header", async () => {
    const body = bounce();
    const forged = await sign("msg_1", String(NOW_S), body, OTHER_KEY);
    for (const override of [
      { "svix-signature": forged },
      { "svix-signature": "v1,bm90IGEgc2lnbmF0dXJl" },
      { "svix-signature": "" },
      { "svix-signature": null },
      { "svix-id": "msg_other" },
      { "svix-id": null },
      { "svix-timestamp": null },
      { "svix-timestamp": "yesterday" },
    ]) {
      const res = await handleResendWebhook(await delivery(body, "msg_1", override));
      expect(res.status, JSON.stringify(override)).toBe(401);
    }
    const tampered = new Request(URL, {
      method: "POST",
      headers: {
        "svix-id": "msg_1",
        "svix-timestamp": String(NOW_S),
        "svix-signature": await sign("msg_1", String(NOW_S), body),
      },
      body: bounce({ to: ["someone-else@example.test"] }),
    });
    expect((await handleResendWebhook(tampered)).status).toBe(401);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("accepts a delivery when any v1 entry of several is right", async () => {
    const body = bounce();
    const good = await sign("msg_1", String(NOW_S), body);
    const bad = await sign("msg_1", String(NOW_S), body, OTHER_KEY);
    const res = await handleResendWebhook(
      await delivery(body, "msg_1", { "svix-signature": `v0,${bad.slice(3)} ${bad} ${good}` }),
    );
    expect(res.status).toBe(200);
    // The same bytes under another version are not a signature.
    const wrongVersion = await handleResendWebhook(
      await delivery(body, "msg_1", { "svix-signature": `v2,${good.slice(3)}` }),
    );
    expect(wrongVersion.status).toBe(401);
  });

  it("refuses a timestamp more than five minutes from now, either way", async () => {
    const body = bounce();
    const at = async (ts: number) =>
      (
        await handleResendWebhook(
          await delivery(body, "msg_1", {
            "svix-timestamp": String(ts),
            "svix-signature": await sign("msg_1", String(ts), body),
          }),
        )
      ).status;
    expect(await at(NOW_S - 301)).toBe(401);
    expect(await at(NOW_S + 301)).toBe(401);
    expect(await at(NOW_S - 240)).toBe(200);
    expect(await at(NOW_S + 240)).toBe(200);
  });

  it("accepts the secret with or without its whsec_ prefix, and nothing else", async () => {
    const headers = {
      id: "msg_1",
      timestamp: String(NOW_S),
      signature: await sign("msg_1", String(NOW_S), "{}"),
    };
    expect(await verifyResendSignature(SECRET, headers, "{}", NOW_S * 1000)).toBe(true);
    expect(await verifyResendSignature(b64(KEY), headers, "{}", NOW_S * 1000)).toBe(true);
    expect(await verifyResendSignature("whsec_", headers, "{}", NOW_S * 1000)).toBe(false);
    expect(await verifyResendSignature("whsec_%%%", headers, "{}", NOW_S * 1000)).toBe(false);
    expect(await verifyResendSignature(`whsec_${b64(OTHER_KEY)}`, headers, "{}", NOW_S * 1000)).toBe(false);
  });

  it("answers 503, reading nothing, while RESEND_WEBHOOK_SECRET is not set", async () => {
    for (const raw of ["", "   "]) {
      vi.stubEnv("RESEND_WEBHOOK_SECRET", raw);
      const res = await handleResendWebhook(await delivery(bounce()));
      expect(res.status, JSON.stringify(raw)).toBe(503);
    }
    expect(fake.from).not.toHaveBeenCalled();
  });
});
