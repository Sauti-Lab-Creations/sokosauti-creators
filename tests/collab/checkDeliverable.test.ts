// checkDeliverableForUser (src/lib/collab.server.ts), behind the create flow's checkDeliverable: the
// funding check that publishDeliverable has always made, as an answer. The webhook's pushed escrow
// state is read first, then the relay's booking list. A definite "no" comes back with a reason; a
// relay that keeps failing is still an error. publishDeliverable keeps refusing on the same check.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ escrow: null as { escrow_status: string } | null }));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const b = {
        select: () => b,
        or: () => b,
        limit: () => b,
        maybeSingle: async () => ({ data: h.escrow, error: null }),
      };
      return b;
    },
  },
}));

import {
  checkDeliverableForUser,
  publishDeliverableForUser,
  type DeliverableCheck,
} from "../../src/lib/collab.server";

const USER = "11111111-2222-3333-4444-555555555555";
const BOOKING = "66666666-7777-4888-8999-000000000000";
const RELAY_URL = "https://sokosauti.test/api/public/creators/collab-relay";

let replies: Array<{ status: number; body: string }>;
const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => {
  const reply = replies.shift();
  if (!reply) throw new Error("unexpected fetch");
  return new Response(reply.body, { status: reply.status });
});
const actions = () =>
  fetchMock.mock.calls.map(
    ([, init]) => (JSON.parse(String(init?.body)) as { action: string }).action,
  );
const bookings = (...rows: unknown[]) => ({
  status: 200,
  body: JSON.stringify({ ok: true, bookings: rows }),
});

beforeEach(() => {
  h.escrow = null;
  replies = [];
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

describe("checkDeliverableForUser: the pushed escrow state", () => {
  it("funded is ok, without asking the relay", async () => {
    h.escrow = { escrow_status: "funded" };
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refunded and released are answers with their reason", async () => {
    h.escrow = { escrow_status: "refunded" };
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "refunded",
      message: "This campaign was refunded to the brand. Uploads are closed.",
    });
    h.escrow = { escrow_status: "released" };
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "released",
      message: "This campaign is already settled. Uploads are closed.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("checkDeliverableForUser: the relay's booking", () => {
  it("is ok when the booking can take deliverables or is funded", async () => {
    replies = [
      bookings({ id: BOOKING, can_upload_deliverables: true }),
      bookings({ id: BOOKING, escrow: { escrow_funded: true } }),
    ];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({ ok: true });
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({ ok: true });
    expect(actions()).toEqual(["bookings.list", "bookings.list"]);
  });

  it("an unfunded booking is `unfunded`", async () => {
    replies = [bookings({ id: BOOKING, escrow_status: "awaiting_funding" })];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "unfunded",
      message: "Brands must fund this campaign before you can upload.",
    });
  });

  it("names refunded and released from the relay too; any other closed state is `unfunded`", async () => {
    replies = [
      bookings({ id: BOOKING, escrow: { status: "refunded" } }),
      bookings({ id: BOOKING, escrow_status: "released" }),
      bookings({ id: BOOKING, escrow_status: "disputed" }),
    ];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "refunded",
      message: "This campaign was refunded to the brand. Uploads are closed.",
    });
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "released",
      message: "This campaign is already settled. Uploads are closed.",
    });
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "unfunded",
      message: "Uploads are closed for this campaign (disputed).",
    });
  });

  it("a booking the relay doesn't list is `not_found`", async () => {
    replies = [bookings({ id: "someone-else" })];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "not_found",
      message: "We couldn't find this booking.",
    });
  });

  it("a booking with no escrow status lets the delivery through, as assertFunded always has", async () => {
    replies = [bookings({ id: BOOKING })];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({ ok: true });
  });

  it("no user-facing message uses a dash aside", async () => {
    replies = [
      bookings({ id: BOOKING, escrow_status: "awaiting_funding" }),
      bookings({ id: BOOKING, escrow_status: "cancelled" }),
      bookings({ id: "someone-else" }),
    ];
    const answers: DeliverableCheck[] = [];
    for (let i = 0; i < 3; i++) answers.push(await checkDeliverableForUser(USER, BOOKING));
    for (const escrow_status of ["refunded", "released"]) {
      h.escrow = { escrow_status };
      answers.push(await checkDeliverableForUser(USER, BOOKING));
    }
    for (const a of answers) {
      expect(a.ok).toBe(false);
      if (!a.ok) expect(a.message).not.toMatch(/[\u2013\u2014]/);
    }
  });

  it("an answer without a booking list lets the delivery through, as before", async () => {
    replies = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({ ok: true });
  });

  it("a relay that keeps failing is an error, not an answer", async () => {
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
      run();
      return 0;
    }) as unknown as typeof setTimeout);
    replies = [
      { status: 503, body: "unavailable" },
      { status: 503, body: "unavailable" },
      { status: 503, body: "unavailable" },
    ];
    await expect(checkDeliverableForUser(USER, BOOKING)).rejects.toThrow(
      "Relay bookings.list failed",
    );
  });
});

describe("publishDeliverableForUser", () => {
  it("still refuses an unfunded booking with the check's message, and publishes nothing", async () => {
    replies = [bookings({ id: BOOKING, escrow_status: "awaiting_funding" })];
    await expect(
      publishDeliverableForUser(USER, { booking_id: BOOKING, content_type: "reel" }),
    ).rejects.toThrow("Brands must fund this campaign before you can upload.");
    expect(actions()).toEqual(["bookings.list"]);
  });

  it("publishes once the check passes", async () => {
    h.escrow = { escrow_status: "funded" };
    replies = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await expect(
      publishDeliverableForUser(USER, { booking_id: BOOKING, content_type: "reel" }),
    ).resolves.toEqual({ ok: true });
    expect(actions()).toEqual(["deliverable.publish"]);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(RELAY_URL);
  });
});
