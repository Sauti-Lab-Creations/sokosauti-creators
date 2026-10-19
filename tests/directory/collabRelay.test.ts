// The collab relay call: one signed request to SokoSauti's web app route. Any answer
// from it, the relay's own 404s (business errors) included, is final; 5xx, 429 and
// network errors are retried at the same route.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  WORKER_RELAY_PATH,
  getRateCardForUser,
  listBookingsForUser,
  relayUrl,
} from "../../src/lib/collab.server";

const USER = "11111111-2222-3333-4444-555555555555";
const RELAY_URL = "https://sokosauti.test/api/public/creators/collab-relay";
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

// The retry waits (400ms, 800ms) pass at once.
function skipRetryWaits() {
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
    run();
    return 0;
  }) as unknown as typeof setTimeout);
}

const hmac = (secret: string, body: string) =>
  `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

beforeEach(() => {
  replies = {};
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "directory-secret");
  vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test/");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("relayUrl", () => {
  it("is the web app's relay route at SOKOSAUTI_SYNC_URL", () => {
    expect(relayUrl()).toBe(RELAY_URL);
    expect(WORKER_RELAY_PATH).toBe("/api/public/creators/collab-relay");
  });

  it("calls sokosauti.com without SOKOSAUTI_SYNC_URL, and needs no sync secret", () => {
    vi.stubEnv("SOKOSAUTI_SYNC_URL", undefined);
    vi.stubEnv("SOKOSAUTI_SYNC_SECRET", undefined);
    vi.stubEnv("CREATORS_SYNC_SECRET", undefined);
    expect(relayUrl()).toBe("https://sokosauti.com/api/public/creators/collab-relay");
  });

  it("treats an empty or blank SOKOSAUTI_SYNC_URL as unset, never a relative URL", () => {
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "");
    expect(relayUrl()).toBe("https://sokosauti.com/api/public/creators/collab-relay");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "  ");
    expect(relayUrl()).toBe("https://sokosauti.com/api/public/creators/collab-relay");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", " https://sokosauti.test/ ");
    expect(relayUrl()).toBe(RELAY_URL);
  });
});

describe("callRelay: one route, its answer is final", () => {
  it("sends one signed request to the relay route and returns its answer", async () => {
    replies[RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true, bookings: [] }) }];
    await expect(listBookingsForUser(USER)).resolves.toEqual({ ok: true, bookings: [] });
    const [call] = calls();
    expect(calls()).toHaveLength(1);
    expect(call.url).toBe(RELAY_URL);
    expect(JSON.parse(call.body)).toMatchObject({ action: "bookings.list", external_id: USER });
    expect(call.signature).toBe(hmac("directory-secret", call.body));
    expect(Number(call.timestamp)).toBeGreaterThan(0);
  });

  it('returns the relay\'s own 404 ({"ok":false,"error":"booking_not_found"}) as the error', async () => {
    replies[RELAY_URL] = [{ status: 404, body: BUSINESS_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: booking_not_found",
    );
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL]);
  });

  it("returns the web app's not-found page as the error, calling nothing else", async () => {
    replies[RELAY_URL] = [{ status: 404, body: WORKER_404 }];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      `Relay rate_card.get failed: ${WORKER_404}`,
    );
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL]);
  });

  it("does not retry when the route rejects the request", async () => {
    replies[RELAY_URL] = [
      { status: 401, body: JSON.stringify({ ok: false, error: "invalid_signature" }) },
    ];
    await expect(getRateCardForUser(USER)).rejects.toThrow(
      "Relay rate_card.get failed: invalid_signature",
    );
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL]);
  });

  it("retries a network error at the route", async () => {
    skipRetryWaits();
    replies[RELAY_URL] = ["network error", { status: 200, body: JSON.stringify({ ok: true }) }];
    await expect(getRateCardForUser(USER)).resolves.toEqual({ ok: true });
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL, RELAY_URL]);
  });

  it("retries 5xx and 429 at the route, three tries in all", async () => {
    skipRetryWaits();
    replies[RELAY_URL] = [
      { status: 503, body: "unavailable" },
      { status: 429, body: JSON.stringify({ ok: false, error: "rate_limited" }) },
      { status: 500, body: JSON.stringify({ ok: false, error: "boom" }) },
    ];
    await expect(getRateCardForUser(USER)).rejects.toThrow("Relay rate_card.get failed: boom");
    expect(calls().map((c) => c.url)).toEqual([RELAY_URL, RELAY_URL, RELAY_URL]);
  });
});

describe("callRelay: signing secret", () => {
  it("signs with DIRECTORY_WEBHOOK_SECRET", async () => {
    replies[RELAY_URL] = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await getRateCardForUser(USER);
    const [call] = calls();
    expect(call.signature).toBe(hmac("directory-secret", call.body));
  });

  it("refuses to call without the secret and names it", async () => {
    for (const secret of [undefined, ""]) {
      vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", secret);
      await expect(getRateCardForUser(USER)).rejects.toThrow(
        "Directory relay: DIRECTORY_WEBHOOK_SECRET not configured",
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
