// Signed lifecycle pushes from SokoSauti, now carrying influencer_id = this app's user
// id: every event is scoped to the creator, and a booking.created push emails the
// creator once, sharing the booking_invite_emails claim with the booking-invites poller.
// Pushes still carrying SokoSauti's own influencer id are stored unscoped, as before.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "../billing/fakes";

const state = vi.hoisted(() => ({
  db: null as unknown,
  emails: {} as Record<string, string>,
  userLookupFails: false,
  bookings: {} as Record<string, unknown[]>,
  // Creators whose booking list never answers, and the poller's lists in flight.
  hang: new Set<string>(),
  inFlight: 0,
  maxInFlight: 0,
}));
const enqueueAppEmail = vi.hoisted(() =>
  vi.fn(async (_opts: Record<string, unknown>) => ({ ok: true }) as { ok: boolean }),
);

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return {
      ...((state.db as FakeDb).client() as unknown as Record<string, unknown>),
      auth: {
        admin: {
          getUserById: async (id: string) =>
            state.userLookupFails
              ? { data: { user: null }, error: { message: "lookup failed" } }
              : {
                  data: { user: state.emails[id] ? { id, email: state.emails[id] } : null },
                  error: null,
                },
        },
      },
    };
  },
}));
vi.mock("@/lib/email/enqueue.server", () => ({ enqueueAppEmail }));
vi.mock("@/lib/payout.server", () => ({ callPayout: async () => ({ account: null }) }));
vi.mock("@/lib/collab.server", () => ({
  listBookingsForUser: async (id: string) => {
    state.inFlight++;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    try {
      if (state.hang.has(id)) await new Promise(() => {});
      await Promise.resolve();
      return { bookings: state.bookings[id] ?? [] };
    } finally {
      state.inFlight--;
    }
  },
}));

import { handleDirectoryCollabRequest } from "../../src/lib/directory-collab.server";
import { Route as BookingInvitesRoute } from "../../src/routes/api/public/cron/booking-invites";

const SECRET = "directory-secret";
const CRON_SECRET = "cron-secret";
const CREATOR = "11111111-2222-4333-8444-555555555555";
const SOKO_INFLUENCER = "99999999-8888-4777-8666-555555555555";
const BOOKING = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const ADDRESS = "creator@example.com";

let db: FakeDb;

function deliver(body: Record<string, unknown>): Promise<Response> {
  const raw = JSON.stringify({ sent_at: new Date().toISOString(), ...body });
  return handleDirectoryCollabRequest(
    new Request("https://creators.test/api/public/directory-collab", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SokoSauti-Signature": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`,
        "X-SokoSauti-Timestamp": String(Date.now()),
      },
      body: raw,
    }),
  );
}

const created = (over: Record<string, unknown> = {}) =>
  deliver({
    event: "booking.created",
    booking_id: BOOKING,
    campaign_code: "SS-AAAAAAAA",
    influencer_id: CREATOR,
    booking_status: "pending",
    brand_name: "Acme",
    campaign_title: "Launch reel",
    amount: 150,
    currency: "USD",
    ...over,
  });

type PostHandler = (ctx: { request: Request }) => Promise<Response>;
async function runPoller(): Promise<Response> {
  db.tables["cron_runs"] = []; // skip the 2-minute throttle between runs in one test
  const post = (
    BookingInvitesRoute as unknown as {
      options: { server: { handlers: { POST: PostHandler } } };
    }
  ).options.server.handlers.POST;
  return post({
    request: new Request("https://creators.test/api/public/cron/booking-invites", {
      method: "POST",
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    }),
  });
}

const escrow = (id: string) => db.rows("collab_escrow_state").find((r) => r["booking_id"] === id);
const claims = () => db.rows("booking_invite_emails");
const bookingEmails = () =>
  enqueueAppEmail.mock.calls.filter(([o]) => o["templateName"] === "booking-request");

beforeEach(() => {
  db = new FakeDb();
  state.db = db;
  state.emails = { [CREATOR]: ADDRESS };
  state.userLookupFails = false;
  state.hang = new Set();
  state.inFlight = 0;
  state.maxInFlight = 0;
  state.bookings = {
    [CREATOR]: [
      {
        id: BOOKING,
        status: "pending",
        agreed_amount: 150,
        brief: "Launch reel\nMore",
        brand_name: "Acme",
      },
    ],
  };
  db.seed("profiles", { id: CREATOR, display_name: "Wanjiru", is_premium: true, disabled: false });
  enqueueAppEmail.mockClear();
  enqueueAppEmail.mockImplementation(async () => ({ ok: true }));
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("BOOKING_CRON_SECRET", CRON_SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("directory-collab: influencer_id is this app's user id", () => {
  it("scopes the row to the creator for every pushed event", async () => {
    const events: Array<Record<string, unknown>> = [
      { event: "booking.created", booking_status: "pending" },
      { event: "booking.cancelled", reason: "brand_cancelled" },
      { event: "escrow.funded", escrow_funded: true, creator_payout_usd: 120 },
      { event: "escrow.released", auto: false },
      { event: "escrow.refunded", reason: "unfunded" },
      { event: "payout.updated", payout_status: "processing" },
    ];
    for (const [i, e] of events.entries()) {
      const id = `booking-${i}`;
      const res = await deliver({ ...e, booking_id: id, influencer_id: CREATOR });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({ ok: true, stored: true });
      expect(escrow(id)?.["creator_id"], String(e.event)).toBe(CREATOR);
    }
  });

  it("sends the payout receipt to that creator once", async () => {
    const paid = {
      event: "payout.updated",
      booking_id: BOOKING,
      influencer_id: CREATOR,
      payout_status: "paid",
      amount_minor: 1500000,
      currency: "KES",
      reference: "TRF_1",
    };
    await deliver(paid);
    await deliver(paid);
    const receipts = enqueueAppEmail.mock.calls.filter(
      ([o]) => o["templateName"] === "payout-receipt",
    );
    expect(receipts).toHaveLength(1);
    expect(receipts[0][0]).toMatchObject({ recipientEmail: ADDRESS });
    expect(escrow(BOOKING)?.["receipt_sent_at"]).toBeTruthy();
  });

  it("stores an old SokoSauti influencer id unscoped and sends no email, as before", async () => {
    const res = await created({ influencer_id: SOKO_INFLUENCER });
    await expect(res.json()).resolves.toMatchObject({ ok: true, stored: true });
    expect(escrow(BOOKING)?.["creator_id"]).toBeUndefined();
    expect(claims()).toHaveLength(0);
    expect(enqueueAppEmail).not.toHaveBeenCalled();
  });

  it("keeps a creator_id already on the row when an old-form delivery arrives", async () => {
    db.seed("collab_escrow_state", {
      booking_id: BOOKING,
      creator_id: CREATOR,
      escrow_status: "funded",
      can_upload_deliverables: true,
    });
    await deliver({
      event: "payout.updated",
      booking_id: BOOKING,
      influencer_id: SOKO_INFLUENCER,
      payout_status: "paid",
      amount_minor: 1000,
      currency: "KES",
    });
    expect(escrow(BOOKING)?.["creator_id"]).toBe(CREATOR);
    expect(enqueueAppEmail.mock.calls.map(([o]) => o["templateName"])).toEqual(["payout-receipt"]);
  });
});

describe("booking.created push: one email per booking, shared claim with the poller", () => {
  it("emails the creator once and claims booking_invite_emails; a redelivery sends nothing", async () => {
    const logged = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
    ];
    for (const spy of logged) spy.mockImplementation(() => {});

    for (let i = 0; i < 2; i++) {
      const res = await created();
      expect(res.status).toBe(200);
    }

    expect(bookingEmails()).toHaveLength(1);
    expect(bookingEmails()[0][0]).toMatchObject({
      recipientEmail: ADDRESS,
      idempotencyKey: `booking-request-${BOOKING}`,
      templateData: {
        name: "Wanjiru",
        brandName: "Acme",
        campaignTitle: "Launch reel",
        amount: "USD 150",
      },
    });
    expect(claims()).toEqual([
      expect.objectContaining({ booking_id: BOOKING, creator_id: CREATOR }),
    ]);
    expect(escrow(BOOKING)).toMatchObject({ creator_id: CREATOR, booking_status: "pending" });
    const output = logged.flatMap((s) => s.mock.calls).map((c) => c.map(String).join(" "));
    expect(output.some((line) => line.includes(ADDRESS))).toBe(false);
  });

  it("the poller sends nothing for a booking the push already emailed", async () => {
    await created();
    const res = await runPoller();
    await expect(res.json()).resolves.toEqual({ ok: true, sent: 0, checked: 1, left: 0 });
    expect(bookingEmails()).toHaveLength(1);
    expect(claims()).toHaveLength(1);
  });

  it("the push sends nothing for a booking the poller already emailed", async () => {
    const res = await runPoller();
    await expect(res.json()).resolves.toEqual({ ok: true, sent: 1, checked: 1, left: 0 });
    await created();
    expect(bookingEmails()).toHaveLength(1);
    expect(claims()).toHaveLength(1);
    expect(escrow(BOOKING)?.["creator_id"]).toBe(CREATOR);
  });

  it("does not claim when the user lookup fails or the account is disabled, so the poller decides", async () => {
    state.userLookupFails = true;
    await created();
    expect(claims()).toHaveLength(0);

    state.userLookupFails = false;
    db.rows("profiles")[0]["disabled"] = true;
    await created({ booking_id: "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee" });
    expect(claims()).toHaveLength(0);
    expect(enqueueAppEmail).not.toHaveBeenCalled();
  });

  it("claims but sends nothing to an internal placeholder address, like the poller", async () => {
    state.emails[CREATOR] = "u-1@sokosauti.local";
    await created();
    expect(claims()).toHaveLength(1);
    expect(enqueueAppEmail).not.toHaveBeenCalled();
  });

  it("emails only a pending booking addressed by booking_id", async () => {
    await created({ booking_status: "accepted" });
    await created({ booking_id: undefined, campaign_code: "SS-CCCCCCCC" });
    expect(claims()).toHaveLength(0);
    expect(enqueueAppEmail).not.toHaveBeenCalled();
  });

  it("a late create after a cancel keeps the booking cancelled and emails nobody", async () => {
    await deliver({ event: "booking.cancelled", booking_id: BOOKING, influencer_id: CREATOR });
    await created();
    expect(escrow(BOOKING)?.["booking_status"]).toBe("cancelled");
    expect(claims()).toHaveLength(0);
    expect(enqueueAppEmail).not.toHaveBeenCalled();
  });

  it("never answers 5xx when the email step throws", async () => {
    enqueueAppEmail.mockImplementation(async () => {
      throw new Error("queue down");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await created();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, stored: true });
  });
});

describe("booking-invites poller: a bounded run that answers inside the scheduler's timeout", () => {
  const premium = (n: number) =>
    Array.from({ length: n }, (_, i) => {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      db.seed("profiles", { id, display_name: `Creator ${i}`, is_premium: true, disabled: false });
      return id;
    });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("checks at most five creators at a time and reports every one as checked", async () => {
    premium(12);
    const res = await runPoller();
    await expect(res.json()).resolves.toEqual({ ok: true, sent: 1, checked: 13, left: 0 });
    expect(state.maxInFlight).toBeGreaterThan(1);
    expect(state.maxInFlight).toBeLessThanOrEqual(5);
    expect(bookingEmails()).toHaveLength(1);
  });

  it("cuts off a booking list that never answers after 8 s and still emails the others", async () => {
    vi.useFakeTimers();
    const stuck = premium(3);
    stuck.forEach((id) => state.hang.add(id));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pending = runPoller();
    await vi.advanceTimersByTimeAsync(8_000);
    const res = await pending;
    await expect(res.json()).resolves.toEqual({ ok: true, sent: 1, checked: 4, left: 0 });
    expect(bookingEmails()).toHaveLength(1);
    expect(warn.mock.calls.filter(([m]) => m === "[booking-invites] list failed")).toHaveLength(3);
  });

  it("starts no creator after the 20 s budget and leaves the rest for a later run", async () => {
    vi.useFakeTimers();
    premium(20).forEach((id) => state.hang.add(id));
    state.hang.add(CREATOR);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pending = runPoller();
    // Five at a time, each cut off at 8 s: starts at 0, 8 and 16 s; at 24 s the budget is spent.
    await vi.advanceTimersByTimeAsync(24_000);
    const res = await pending;
    await expect(res.json()).resolves.toEqual({ ok: true, sent: 0, checked: 15, left: 6 });
    expect(warn.mock.calls.some(([m]) => String(m).includes("6 creators left"))).toBe(true);
    expect(claims()).toHaveLength(0);
  });

  it("answers 401, never 500, for a wrong or non-ASCII token", async () => {
    const post = (
      BookingInvitesRoute as unknown as {
        options: { server: { handlers: { POST: PostHandler } } };
      }
    ).options.server.handlers.POST;
    for (const token of ["wrong", "cron-secrét", "é", `${CRON_SECRET}x`]) {
      const res = await post({
        request: new Request("https://creators.test/api/public/cron/booking-invites", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }),
      });
      expect(res.status).toBe(401);
    }
    expect(claims()).toHaveLength(0);
  });
});
