// The collab relay call: SokoSauti's web app route first, then the edge functions
// directory-collab-relay and the old marketplace-collab-relay, each only when
// nothing is served at the previous URL. Any answer from a relay, its own 404s
// (business errors) included, is final.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  LEGACY_RELAY_URL,
  RELAY_URL,
  WORKER_RELAY_PATH,
  getRateCardForUser,
  listBookingsForUser,
  relayUrls,
} from "../../src/lib/collab.server";
import { isMissingEndpoint } from "../../src/lib/directory-webhook.server";

const USER = "11111111-2222-3333-4444-555555555555";
const WORKER_URL = "https://sokosauti.test/api/public/creators/collab-relay";
const PLATFORM_404 = JSON.stringify({
  code: "NOT_FOUND",
  message: "Requested function was not found",
});
// What the SokoSauti web app answers for a path it has no route for.
const WORKER_404 = "<!DOCTYPE html><html><head><title>Not Found</title></head><body></body></html>";
const BUSINESS_404 = JSON.stringify({ ok: false, error: "booking_not_found" });

type Reply = { status: number; body: string } | "network error";
let replies: Record<string, Reply[]>;
const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  const queue = replies[String(input)] ?? [];
  const reply = queue.shift();
  if (!reply) throw new Error(`unexpected fetch ${String(input)}`);
  if (reply === "network error") throw new TypeError("fetch failed");
  return new Response(reply.body, { status: reply.status });
});

function calls() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    body: String(init?.body),
    signature: (init?.headers as Record<string, string>)["X-SokoSauti-Signature"],
    timestamp: (init?.headers as Record<string, string>)["X-SokoSauti-Timestamp"],
  }));
}

beforeEach(() => {
  replies = {};
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "new-secret");
  vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", undefined);
  vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("isMissingEndpoint", () => {
  it("is true for the platform's 404: NOT_FOUND JSON, plain text, or no body", () => {
    expect(isMissingEndpoint(404, PLATFORM_404)).toBe(true);
    expect(isMissingEndpoint(404, "Not Found")).toBe(true);
    expect(isMissingEndpoint(404, "")).toBe(true);
    expect(isMissingEndpoint(404, "[]")).toBe(true);
    expect(isMissingEndpoint(404, "null")).toBe(true);
    expect(isMissingEndpoint(404, JSON.stringify({ ok: "false" }))).toBe(true);
  });

  it("is true for the web app's 404 for an unknown path: its HTML page or non-relay JSON", () => {
    expect(isMissingEndpoint(404, WORKER_404)).toBe(true);
    expect(isMissingEndpoint(404, JSON.stringify({ statusCode: 404, message: "Not Found" }))).toBe(
      true,
    );
  });

  it("is false for the relay's own 404s, which always carry a boolean ok", () => {
    expect(isMissingEndpoint(404, BUSINESS_404)).toBe(false);
    expect(isMissingEndpoint(404, JSON.stringify({ ok: true }))).toBe(false);
  });

  it("is false for any other status", () => {
    expect(isMissingEndpoint(200, PLATFORM_404)).toBe(false);
    expect(isMissingEndpoint(500, PLATFORM_404)).toBe(false);
    expect(isMissingEndpoint(401, "invalid signature")).toBe(false);
  });
});

describe("relayUrls", () => {
  it("lists the web app route, then directory-collab-relay, then marketplace-collab-relay", () => {
    expect(relayUrls()).toEqual([WORKER_URL, RELAY_URL, LEGACY_RELAY_URL]);
    expect(WORKER_RELAY_PATH).toBe("/api/public/creators/collab-relay");
    expect(RELAY_URL).toMatch(/\/functions\/v1\/directory-collab-relay$/);
    expect(LEGACY_RELAY_URL).toMatch(/\/functions\/v1\/marketplace-collab-relay$/);
  });

  it("calls sokosauti.com without SOKOSAUTI_SYNC_URL, and needs no sync secret", () => {
    vi.stubEnv("SOKOSAUTI_SYNC_URL", undefined);
    vi.stubEnv("SOKOSAUTI_SYNC_SECRET", undefined);
    vi.stubEnv("CREATORS_SYNC_SECRET", undefined);
    expect(relayUrls()[0]).toBe("https://sokosauti.com/api/public/creators/collab-relay");
  });

  it("treats an empty or blank SOKOSAUTI_SYNC_URL as unset, never a relative URL", () => {
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "");
    expect(relayUrls()[0]).toBe("https://sokosauti.com/api/public/creators/collab-relay");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "  ");
    expect(relayUrls()[0]).toBe("https://sokosauti.com/api/public/creators/collab-relay");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", " https://sokosauti.test/ ");
    expect(relayUrls()[0]).toBe(WORKER_URL);
  });
});

describe("callRelay: the web app route first", () => {
  it("calls the web app route and stops there when it answers", async () => {
    replies[WORKER_URL] = [{ status: 200, body: JSON.stringify({ ok: true, rate_card: null }) }];
    await expect(getRateCardForUser(USER)).resolves.toEqual({ ok: true, rate_card: null });
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL]);
  });

  it("falls back to directory-collab-relay on the web app's HTML 404, with the same signed request", async () => {
    replies[WORKER_URL] = [{ status: 404, body: WORKER_404 }];
    replies[RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true, bookings: [] }) }];
    await expect(listBookingsForUser(USER)).resolves.toEqual({ ok: true, bookings: [] });
    const [first, second] = calls();
    expect(calls()).toHaveLength(2);
    expect(first.url).toBe(WORKER_URL);
    expect(second.url).toBe(RELAY_URL);
    expect(second.body).toBe(first.body);
    expect(second.signature).toBe(first.signature);
    expect(second.timestamp).toBe(first.timestamp);
    expect(JSON.parse(first.body)).toMatchObject({ action: "bookings.list", external_id: USER });
  });

  it('does not fall back on the web app relay\'s own 404 ({"ok":false,"error":"booking_not_found"})', async () => {
    replies[WORKER_URL] = [{ status: 404, body: BUSINESS_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: booking_not_found",
    );
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL]);
  });

  it("does not fall back when the web app route rejects the request", async () => {
    replies[WORKER_URL] = [
      { status: 401, body: JSON.stringify({ ok: false, error: "invalid_signature" }) },
    ];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: invalid_signature",
    );
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL]);
  });

  it("retries a network error from the web app route there, without falling back", async () => {
    // The retry waits (400ms, 800ms) pass at once.
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
      run();
      return 0;
    }) as unknown as typeof setTimeout);
    replies[WORKER_URL] = ["network error", { status: 200, body: JSON.stringify({ ok: true }) }];
    await expect(getRateCardForUser(USER)).resolves.toEqual({ ok: true });
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL, WORKER_URL]);
  });
});

describe("callRelay: the edge functions as fallbacks", () => {
  it('falls back to marketplace-collab-relay on a platform 404 ({"code":"NOT_FOUND"}), with the same signed body', async () => {
    replies[WORKER_URL] = [{ status: 404, body: WORKER_404 }];
    replies[RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    replies[LEGACY_RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true, bookings: [] }) }];
    await expect(listBookingsForUser(USER)).resolves.toEqual({ ok: true, bookings: [] });
    const [first, second, third] = calls();
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL, RELAY_URL, LEGACY_RELAY_URL]);
    expect(third.body).toBe(first.body);
    expect(third.signature).toBe(first.signature);
    expect(second.signature).toBe(first.signature);
  });

  it("falls back on a plain-text platform 404", async () => {
    replies[WORKER_URL] = [{ status: 404, body: WORKER_404 }];
    replies[RELAY_URL] = [{ status: 404, body: "Not Found" }];
    replies[LEGACY_RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await expect(getRateCardForUser(USER)).resolves.toEqual({ ok: true });
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL, RELAY_URL, LEGACY_RELAY_URL]);
  });

  it('does not fall back on directory-collab-relay\'s own 404 ({"ok":false,"error":"booking_not_found"})', async () => {
    replies[WORKER_URL] = [{ status: 404, body: WORKER_404 }];
    replies[RELAY_URL] = [{ status: 404, body: BUSINESS_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: booking_not_found",
    );
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL, RELAY_URL]);
  });

  it("tries each URL once: a 404 from the old name too is the answer", async () => {
    replies[WORKER_URL] = [{ status: 404, body: WORKER_404 }];
    replies[RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    replies[LEGACY_RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      `Relay rate_card.get failed: ${PLATFORM_404}`,
    );
    expect(calls().map((c) => c.url)).toEqual([WORKER_URL, RELAY_URL, LEGACY_RELAY_URL]);
  });

  it("returns the old relay's business 404 as before", async () => {
    replies[WORKER_URL] = [{ status: 404, body: WORKER_404 }];
    replies[RELAY_URL] = [{ status: 404, body: PLATFORM_404 }];
    replies[LEGACY_RELAY_URL] = [{ status: 404, body: BUSINESS_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: booking_not_found",
    );
    expect(calls()).toHaveLength(3);
  });
});

describe("callRelay: signing secret", () => {
  const hmac = (secret: string, body: string) =>
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  it("signs with DIRECTORY_WEBHOOK_SECRET while both are set", async () => {
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    replies[WORKER_URL] = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await getRateCardForUser(USER);
    const [call] = calls();
    expect(call.signature).toBe(hmac("new-secret", call.body));
  });

  it("signs with DIRECTORY_WEBHOOK_SECRET when only it is set", async () => {
    replies[WORKER_URL] = [{ status: 200, body: JSON.stringify({ ok: true }) }];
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
