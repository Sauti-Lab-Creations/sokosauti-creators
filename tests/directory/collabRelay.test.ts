// The collab relay call during stage 1 of the rename: directory-collab-relay first,
// and the old marketplace-collab-relay once, only when the platform says the new
// function does not exist. The relay's own 404s (business errors) are final.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LEGACY_RELAY_URL,
  RELAY_URL,
  getRateCardForUser,
  isMissingRelayFunction,
  listBookingsForUser,
} from "../../src/lib/collab.server";

const USER = "11111111-2222-3333-4444-555555555555";
const PLATFORM_404 = JSON.stringify({
  code: "NOT_FOUND",
  message: "Requested function was not found",
});
const BUSINESS_404 = JSON.stringify({ ok: false, error: "booking_not_found" });

type Reply = { status: number; body: string };
let replies: Record<string, Reply[]>;
const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  const queue = replies[String(input)] ?? [];
  const reply = queue.shift();
  if (!reply) throw new Error(`unexpected fetch ${String(input)}`);
  return new Response(reply.body, { status: reply.status });
});

function calls() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    body: String(init?.body),
    signature: (init?.headers as Record<string, string>)["X-SokoSauti-Signature"],
  }));
}

beforeEach(() => {
  replies = {};
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "new-secret");
  vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("isMissingRelayFunction", () => {
  it("is true for the platform's 404: NOT_FOUND JSON, plain text, or no body", () => {
    expect(isMissingRelayFunction(404, PLATFORM_404)).toBe(true);
    expect(isMissingRelayFunction(404, "Not Found")).toBe(true);
    expect(isMissingRelayFunction(404, "")).toBe(true);
    expect(isMissingRelayFunction(404, "[]")).toBe(true);
    expect(isMissingRelayFunction(404, "null")).toBe(true);
    expect(isMissingRelayFunction(404, JSON.stringify({ ok: "false" }))).toBe(true);
  });

  it("is false for the relay's own 404s, which always carry a boolean ok", () => {
    expect(isMissingRelayFunction(404, BUSINESS_404)).toBe(false);
    expect(isMissingRelayFunction(404, JSON.stringify({ ok: true }))).toBe(false);
  });

  it("is false for any other status", () => {
    expect(isMissingRelayFunction(200, PLATFORM_404)).toBe(false);
    expect(isMissingRelayFunction(500, PLATFORM_404)).toBe(false);
    expect(isMissingRelayFunction(401, "invalid signature")).toBe(false);
  });
});

describe("callRelay: fallback to the old relay name", () => {
  it("calls directory-collab-relay and stops there when it answers", async () => {
    replies[RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true, rate_card: null }) }];
    await expect(getRateCardForUser(USER)).resolves.toEqual({ ok: true, rate_card: null });
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL]);
    expect(RELAY_URL).toMatch(/\/functions\/v1\/directory-collab-relay$/);
  });

  it('falls back once on a platform 404 ({"code":"NOT_FOUND"}), with the same signed body', async () => {
    replies[RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    replies[LEGACY_RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true, bookings: [] }) }];
    await expect(listBookingsForUser(USER)).resolves.toEqual({ ok: true, bookings: [] });
    const [first, second] = calls();
    expect(calls()).toHaveLength(2);
    expect(first.url).toBe(RELAY_URL);
    expect(second.url).toBe(LEGACY_RELAY_URL);
    expect(LEGACY_RELAY_URL).toMatch(/\/functions\/v1\/marketplace-collab-relay$/);
    expect(second.body).toBe(first.body);
    expect(second.signature).toBe(first.signature);
    expect(JSON.parse(first.body)).toMatchObject({ action: "bookings.list", external_id: USER });
  });

  it("falls back on a plain-text platform 404", async () => {
    replies[RELAY_URL] = [{ status: 404, body: "Not Found" }];
    replies[LEGACY_RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await expect(getRateCardForUser(USER)).resolves.toEqual({ ok: true });
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL, LEGACY_RELAY_URL]);
  });

  it('does not fall back on the relay\'s own 404 ({"ok":false,"error":"booking_not_found"})', async () => {
    replies[RELAY_URL] = [{ status: 404, body: BUSINESS_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: booking_not_found",
    );
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL]);
  });

  it("falls back only once: a 404 from the old name too is the answer", async () => {
    replies[RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    replies[LEGACY_RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      `Relay rate_card.get failed: ${PLATFORM_404}`,
    );
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL, LEGACY_RELAY_URL]);
  });

  it("returns the old relay's business 404 as before", async () => {
    replies[RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    replies[LEGACY_RELAY_URL] = [{ status: 404, body: BUSINESS_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: booking_not_found",
    );
    expect(calls()).toHaveLength(2);
  });
});

describe("callRelay: signing secret", () => {
  const hmac = (secret: string, body: string) =>
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  it("signs with MARKETPLACE_WEBHOOK_SECRET while both are set", async () => {
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    replies[RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await getRateCardForUser(USER);
    const [call] = calls();
    expect(call.signature).toBe(hmac("old-secret", call.body));
  });

  it("signs with DIRECTORY_WEBHOOK_SECRET when only it is set", async () => {
    replies[RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await getRateCardForUser(USER);
    const [call] = calls();
    expect(call.signature).toBe(hmac("new-secret", call.body));
  });

  it("refuses to call without a secret and names both variables", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "DIRECTORY_WEBHOOK_SECRET (or MARKETPLACE_WEBHOOK_SECRET) not configured",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
