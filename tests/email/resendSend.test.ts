import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  send: vi.fn(),
  fetch: vi.fn(),
  insert: vi.fn(),
  lookup: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@lovable.dev/email-js", async (original) => {
  const actual = await original<typeof import("@lovable.dev/email-js")>();
  return { ...actual, sendLovableEmail: fake.send };
});
vi.mock("../../src/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: fake.from },
}));

import { enqueueAppEmail } from "../../src/lib/email/enqueue.server";
import { resendApiKey } from "../../src/lib/email/resend.server";
import { TEMPLATES } from "../../src/lib/email-templates/registry";

const booking = {
  templateName: "booking-request",
  recipientEmail: "Creator@example.test",
  idempotencyKey: "booking-request-booking1",
  fromName: "SokoSauti Bookings",
  fromLocalPart: "bookings",
  templateData: { name: "Amina", brandName: "Brand", campaignTitle: "Launch", amount: "KES 100" },
};
const payout = {
  templateName: "payout-receipt",
  recipientEmail: "creator@example.test",
  idempotencyKey: "payout-receipt-SS-1",
  fromName: "SokoSauti Creators",
  fromLocalPart: "payouts",
  templateData: { name: "Amina", campaignCode: "SS-1", amount: "KES 100" },
};

const okResponse = () =>
  new Response(JSON.stringify({ id: "resend-id-1" }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
const lastRequest = () => {
  const [url, init] = fake.fetch.mock.calls[0] as [string, RequestInit];
  return {
    url,
    init,
    headers: init.headers as Record<string, string>,
    body: JSON.parse(String(init.body)),
  };
};
const logged = () =>
  JSON.stringify([
    ...(console.error as unknown as { mock: { calls: unknown[] } }).mock.calls,
    ...(console.warn as unknown as { mock: { calls: unknown[] } }).mock.calls,
    ...(console.log as unknown as { mock: { calls: unknown[] } }).mock.calls,
  ]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LOVABLE_API_KEY", "local-test-key");
  vi.stubEnv("RESEND_API_KEY", "re_test_key");
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", fake.fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  fake.send.mockResolvedValue({ success: true });
  fake.fetch.mockImplementation(async () => okResponse());
  fake.insert.mockResolvedValue({ error: null });
  fake.lookup.mockResolvedValue({ data: [], error: null });
  fake.from.mockImplementation((table: string) =>
    table === "suppressed_emails"
      ? { select: () => ({ eq: () => ({ limit: fake.lookup }) }) }
      : { insert: fake.insert },
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Resend app email sending", () => {
  it("sends the booking request once through Resend from bookings@sokosauti.com", async () => {
    await expect(enqueueAppEmail(booking)).resolves.toEqual({ ok: true });
    expect(fake.fetch).toHaveBeenCalledTimes(1);
    expect(fake.send).not.toHaveBeenCalled();
    const { url, init, headers, body } = lastRequest();
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(headers).toMatchObject({
      Authorization: "Bearer re_test_key",
      "Content-Type": "application/json",
      "Idempotency-Key": "booking-request-booking1",
    });
    expect(body).toMatchObject({
      from: "SokoSauti Bookings <bookings@sokosauti.com>",
      to: ["creator@example.test"],
      subject: "New booking request from Brand — awaiting your acceptance",
    });
    expect(body.html).toContain("<html");
    expect(body.html).toContain("Launch");
    expect(body.text).toContain("Brand has sent you a booking request");
    expect(body.text).not.toContain("<");
    expect(fake.insert).toHaveBeenCalledTimes(1);
    expect(fake.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        template_name: "booking-request",
        recipient_email: "creator@example.test",
        status: "sent",
        message_id: null,
        error_message: null,
      }),
    );
  });

  it("sends the payout receipt from payouts@sokosauti.com with its own key", async () => {
    await expect(enqueueAppEmail(payout)).resolves.toEqual({ ok: true });
    const { headers, body } = lastRequest();
    expect(headers["Idempotency-Key"]).toBe("payout-receipt-SS-1");
    expect(body).toMatchObject({
      from: "SokoSauti Creators <payouts@sokosauti.com>",
      to: ["creator@example.test"],
      subject: "You've been paid for campaign SS-1",
    });
    expect(fake.send).not.toHaveBeenCalled();
  });

  it("renders exactly what the Lovable sender would send", async () => {
    await enqueueAppEmail(booking);
    const viaResend = lastRequest().body;
    vi.stubEnv("RESEND_API_KEY", "");
    await enqueueAppEmail(booking);
    const viaLovable = fake.send.mock.calls[0][0];
    expect(viaResend.subject).toBe(viaLovable.subject);
    expect(viaResend.html).toBe(viaLovable.html);
    expect(viaResend.text).toBe(viaLovable.text);
  });

  it("honours a template-level fixed recipient", async () => {
    const template = TEMPLATES["booking-request"];
    template.to = "Ops@example.test";
    try {
      await enqueueAppEmail(booking);
    } finally {
      delete template.to;
    }
    expect(lastRequest().body.to).toEqual(["ops@example.test"]);
  });

  it("keeps the Lovable path unchanged when the key is not set", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(enqueueAppEmail(booking)).resolves.toEqual({ ok: true });
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(fake.send).toHaveBeenCalledTimes(1);
    expect(fake.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "creator@example.test",
        from: { name: "SokoSauti Bookings", address: "bookings@creators.sokosauti.com" },
        sender_domain: "notification.creators.sokosauti.com",
        idempotency_key: "booking-request-booking1",
      }),
      expect.objectContaining({ apiKey: "local-test-key" }),
    );
    expect(fake.from.mock.calls).toEqual([["email_send_log"]]);
  });

  it("reports a Resend error as a failed send without logging the address", async () => {
    fake.fetch.mockResolvedValue(
      new Response(
        JSON.stringify({
          statusCode: 403,
          name: "validation_error",
          message: "You can only send to creator@example.test",
        }),
        { status: 403 },
      ),
    );
    await expect(enqueueAppEmail(booking)).resolves.toEqual({ ok: false, reason: "http_403" });
    expect(fake.fetch).toHaveBeenCalledTimes(1);
    expect(fake.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_message: "http_403 validation_error" }),
    );
    expect(logged()).not.toContain("@");
  });

  it("drops an error type that is not a plain code", async () => {
    fake.fetch.mockResolvedValue(
      new Response(JSON.stringify({ name: "to creator@example.test" }), { status: 422 }),
    );
    await expect(enqueueAppEmail(booking)).resolves.toEqual({ ok: false, reason: "http_422" });
    expect(fake.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_message: "http_422" }),
    );
  });

  it("skips an address in suppressed_emails and records it as suppressed", async () => {
    fake.lookup.mockResolvedValue({ data: [{ id: "s1" }], error: null });
    await expect(enqueueAppEmail(payout)).resolves.toEqual({ ok: false, reason: "suppressed" });
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.insert).toHaveBeenCalledWith(expect.objectContaining({ status: "suppressed" }));
  });

  it("still sends when the suppression lookup fails", async () => {
    fake.lookup.mockResolvedValue({ data: null, error: { code: "57014" } });
    await expect(enqueueAppEmail(booking)).resolves.toEqual({ ok: true });
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("Resend retries", () => {
  const timedOut = () => new DOMException("The operation timed out.", "TimeoutError");
  const failure = (status: number, name?: string, headers?: Record<string, string>) =>
    new Response(JSON.stringify(name ? { statusCode: status, name, message: "x" } : {}), {
      status,
      headers,
    });
  // Fires the backoff timers until the send settles; fetch itself is mocked.
  const settle = async <T>(p: Promise<T>): Promise<T> => {
    let done = false;
    void p.finally(() => (done = true)).catch(() => {});
    while (!done) await vi.advanceTimersToNextTimerAsync();
    return p;
  };
  const calledAt: number[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    calledAt.length = 0;
    fake.fetch.mockImplementation(async () => {
      calledAt.push(Date.now());
      return okResponse();
    });
  });
  afterEach(() => vi.useRealTimers());

  const respond = (...answers: Array<Response | Error>) => {
    for (const answer of answers) {
      fake.fetch.mockImplementationOnce(async () => {
        calledAt.push(Date.now());
        if (answer instanceof Error) throw answer;
        return answer;
      });
    }
  };

  it("retries a rate limit with the same key and body, after Retry-After", async () => {
    respond(failure(429, "rate_limit_exceeded", { "retry-after": "2" }));
    await expect(settle(enqueueAppEmail(booking))).resolves.toEqual({ ok: true });
    expect(fake.fetch).toHaveBeenCalledTimes(2);
    const [first, second] = fake.fetch.mock.calls as Array<[string, RequestInit]>;
    expect(second[1].body).toBe(first[1].body);
    expect((second[1].headers as Record<string, string>)["Idempotency-Key"]).toBe(
      "booking-request-booking1",
    );
    expect(calledAt[1] - calledAt[0]).toBeGreaterThanOrEqual(2_000);
    expect(fake.insert).toHaveBeenCalledTimes(1);
    expect(fake.insert).toHaveBeenCalledWith(expect.objectContaining({ status: "sent" }));
  });

  it("retries a 5xx, a timeout and a network error", async () => {
    respond(failure(500, "internal_server_error"), timedOut());
    await expect(settle(enqueueAppEmail(booking))).resolves.toEqual({ ok: true });
    expect(fake.fetch).toHaveBeenCalledTimes(3);
    respond(new TypeError("fetch failed"));
    await expect(settle(enqueueAppEmail(payout))).resolves.toEqual({ ok: true });
    expect(fake.fetch).toHaveBeenCalledTimes(5);
  });

  it("gives up after three attempts and logs the last code once", async () => {
    respond(timedOut(), failure(503), new TypeError("fetch failed"));
    await expect(settle(enqueueAppEmail(booking))).resolves.toEqual({
      ok: false,
      reason: "network",
    });
    expect(fake.fetch).toHaveBeenCalledTimes(3);
    expect(fake.insert).toHaveBeenCalledTimes(1);
    expect(fake.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_message: "network" }),
    );
    expect(logged()).not.toContain("@");
  });

  it.each([
    [400, "validation_error"],
    [409, "invalid_idempotent_request"],
    [409, "concurrent_idempotent_requests"],
    [429, "daily_quota_exceeded"],
    [429, "monthly_quota_exceeded"],
  ])("does not retry %i %s", async (status, name) => {
    respond(failure(status, name));
    await expect(settle(enqueueAppEmail(booking))).resolves.toEqual({
      ok: false,
      reason: `http_${status}`,
    });
    expect(fake.fetch).toHaveBeenCalledTimes(1);
    expect(fake.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", error_message: `http_${status} ${name}` }),
    );
  });

  it("does not wait for a Retry-After beyond its time budget", async () => {
    respond(failure(429, "rate_limit_exceeded", { "retry-after": "30" }));
    await expect(settle(enqueueAppEmail(booking))).resolves.toEqual({
      ok: false,
      reason: "http_429",
    });
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });

  it("finishes within 6 s when Resend keeps timing out", async () => {
    const timeouts: number[] = [];
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      timeouts.push(ms);
      return timeout(ms);
    });
    fake.fetch.mockImplementation(async () => {
      calledAt.push(Date.now());
      vi.setSystemTime(Date.now() + timeouts[timeouts.length - 1]);
      throw timedOut();
    });
    const start = Date.now();
    await expect(settle(enqueueAppEmail(booking))).resolves.toEqual({
      ok: false,
      reason: "timeout",
    });
    expect(timeouts[0]).toBe(3_000);
    expect(fake.fetch).toHaveBeenCalledTimes(2);
    expect(Date.now() - start).toBeLessThanOrEqual(6_000);
  });
});

describe("RESEND_API_KEY normalisation", () => {
  it.each([
    ["re_test_key"],
    ['"re_test_key"'],
    ["'re_test_key'"],
    ["Bearer re_test_key"],
    ['  "Bearer re_test_key"\n'],
  ])("reads %j as the bare key", async (raw) => {
    vi.stubEnv("RESEND_API_KEY", raw);
    expect(resendApiKey()).toBe("re_test_key");
    await enqueueAppEmail(booking);
    expect(lastRequest().headers.Authorization).toBe("Bearer re_test_key");
  });

  it.each([[""], ["   "], ['""'], ["Bearer "]])("treats %j as not set", async (raw) => {
    vi.stubEnv("RESEND_API_KEY", raw);
    expect(resendApiKey()).toBeUndefined();
    await enqueueAppEmail(booking);
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(fake.send).toHaveBeenCalledTimes(1);
  });
});
