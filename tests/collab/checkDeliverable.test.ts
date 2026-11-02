// checkDeliverableForUser and publishDeliverableForUser (src/lib/collab.server.ts), behind the create
// flow's checkDeliverable and publishDeliverable (AD-SPEC phase 1b). The check asks SokoSauti's relay
// (deliverable.check, read from the escrow) and never passes silently: a pushed refund or settlement
// closes the booking at once, but pushed state never opens it. A delivery that names its post is
// built from the database; a booked post (post_bookings, migration 0021) is recorded delivered or
// unsent, and a post made without its row is bound first. Before 0021 is applied it all works as it
// did.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  escrow: null as { escrow_status: string } | null,
  /** The posts row a delivery names, as the database has it. */
  post: null as Record<string, unknown> | null,
  profile: null as { handle: string | null } | null,
  /** post_bookings rows by post id; null: the table isn't there (0021 not applied). */
  bookings: null as Map<string, Record<string, unknown>> | null,
  updates: [] as Array<{
    table: string;
    patch: Record<string, unknown>;
    filters: Array<[string, unknown]>;
  }>,
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpc: null as
    | null
    | ((fn: string, args: Record<string, unknown>) => { data: unknown; error: unknown }),
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const query = (table: string) => {
    const q = {
      op: "select",
      patch: {} as Record<string, unknown>,
      filters: [] as Array<[string, unknown]>,
    };
    const result = () => {
      if (table === "post_bookings") {
        if (!h.bookings) {
          return {
            data: null,
            error: { code: "PGRST205", message: "Could not find the table 'public.post_bookings'" },
          };
        }
        if (q.op === "update") {
          h.updates.push({ table, patch: q.patch, filters: q.filters });
          return { data: null, error: null };
        }
        const ids = q.filters.find(([c]) => c === "post_id")?.[1];
        const list = Array.isArray(ids) ? ids : [ids];
        return {
          data: [...h.bookings.values()].filter((r) => list.includes(r.post_id)),
          error: null,
        };
      }
      const row = table === "posts" ? h.post : table === "profiles" ? h.profile : h.escrow;
      return { data: row, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      update: (patch: Record<string, unknown>) => {
        q.op = "update";
        q.patch = patch;
        return b;
      },
      or: () => b,
      eq: (c: string, v: unknown) => {
        q.filters.push([c, v]);
        return b;
      },
      in: (c: string, v: unknown) => {
        q.filters.push([c, v]);
        return b;
      },
      is: () => b,
      limit: () => b,
      maybeSingle: async () => result(),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve(result()).then(ok, bad),
    };
    return b;
  };
  return {
    supabaseAdmin: {
      from: query,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        h.rpcs.push({ fn, args });
        if (h.rpc) return h.rpc(fn, args);
        return {
          data: null,
          error: { code: "PGRST202", message: `Could not find the function public.${fn}` },
        };
      },
      storage: {
        from: () => ({
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
        }),
      },
    },
  };
});

import {
  checkDeliverableForUser,
  publishDeliverableForUser,
  type DeliverableCheck,
} from "../../src/lib/collab.server";

const USER = "11111111-2222-3333-4444-555555555555";
const BOOKING = "66666666-7777-4888-8999-000000000000";
const POST = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const RELAY_URL = "https://sokosauti.test/api/public/creators/collab-relay";

let replies: Array<{ status: number; body: string }>;
const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => {
  const reply = replies.shift();
  if (!reply) throw new Error("unexpected fetch");
  return new Response(reply.body, { status: reply.status });
});
const sentBodies = () =>
  fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
const actions = () => sentBodies().map((b) => b.action);
const json = (status: number, body: unknown) => ({ status, body: JSON.stringify(body) });
const checkOk = (types: Row = { reel: { booked: 2, active: 1, sent_back: [] } }) =>
  json(200, {
    ok: true,
    booking_id: BOOKING,
    campaign_code: "SS-66666666",
    ends_at: "2026-11-30T23:59:59+00:00",
    types,
    brand_name: "Kilimo Fresh Ltd",
    brand: {
      user_id: "brand-1",
      username: "kilimofresh",
      business_name: "Kilimo Fresh Ltd",
      logo_url: "https://cdn.test/k.png",
    },
  });
const refused = (status: number, error: string, extra: Row = {}) =>
  json(status, { ok: false, error, ...extra });
const bookings = (...rows: unknown[]) => json(200, { ok: true, bookings: rows });
const noTimers = () =>
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
    run();
    return 0;
  }) as unknown as typeof setTimeout);

const bookedRow = (over: Row = {}): Row => ({
  post_id: POST,
  creator_id: USER,
  booking_id: BOOKING,
  campaign_code: "SS-66666666",
  brand_name: "Kilimo Fresh Ltd",
  brand_user_id: "brand-1",
  brand_username: "kilimofresh",
  brand_logo_url: null,
  content_type: "reel",
  ends_at: null,
  booking_state: "open",
  paid_at: null,
  delivery_status: "pending",
  deliverable_id: null,
  delivered_at: null,
  attempts: 0,
  last_error: null,
  review_status: "none",
  reviewed_at: null,
  verified_at: "2026-10-30T08:00:00Z",
  removed_at: null,
  removed_reason: null,
  notice_sent_at: null,
  notice_attempts: 0,
  ...over,
});

beforeEach(() => {
  h.escrow = null;
  h.post = null;
  h.profile = null;
  h.bookings = null;
  h.updates = [];
  h.rpcs = [];
  h.rpc = null;
  replies = [];
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "directory-secret");
  vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test/");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("checkDeliverableForUser: the pushed escrow state", () => {
  it("refunded and released close the booking at once, without asking the relay", async () => {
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

  it("a pushed funded never opens it: the relay is asked all the same", async () => {
    h.escrow = { escrow_status: "funded" };
    replies = [refused(409, "campaign_ended")];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toMatchObject({
      ok: false,
      reason: "ended",
    });
    expect(actions()).toEqual(["deliverable.check"]);
  });
});

describe("checkDeliverableForUser: SokoSauti's deliverable.check", () => {
  it("is ok with the brand SokoSauti names and the format's free slots", async () => {
    replies = [checkOk({ reel: { booked: 2, active: 2, sent_back: [{ deliverable_id: "d1" }] } })];
    await expect(checkDeliverableForUser(USER, BOOKING, "reel")).resolves.toEqual({
      ok: true,
      booking: {
        bookingId: BOOKING,
        campaignCode: "SS-66666666",
        endsAt: "2026-11-30T23:59:59+00:00",
        brand: {
          user_id: "brand-1",
          username: "kilimofresh",
          business_name: "Kilimo Fresh Ltd",
          logo_url: "https://cdn.test/k.png",
        },
        slotsLeft: 1,
      },
    });
    expect(sentBodies()[0]).toMatchObject({
      action: "deliverable.check",
      booking_id: BOOKING,
      content_type: "reel",
    });
    expect(String(fetchMock.mock.calls[0]![0])).toBe(RELAY_URL);
  });

  it.each([
    ["escrow_not_funded", 409, "unfunded", "Brands must fund this campaign before you can upload."],
    [
      "booking_not_accepted",
      409,
      "unfunded",
      "Brands must fund this campaign before you can upload.",
    ],
    [
      "escrow_refunded",
      409,
      "refunded",
      "This campaign was refunded to the brand. Uploads are closed.",
    ],
    ["escrow_released", 409, "released", "This campaign is already settled. Uploads are closed."],
    ["campaign_ended", 409, "ended", "This campaign has ended. Uploads are closed."],
    [
      "content_type_quota_reached",
      409,
      "type_full",
      "This booking already has every post of this kind it booked.",
    ],
    [
      "content_type_not_in_booking",
      409,
      "type_full",
      "This booking already has every post of this kind it booked.",
    ],
    ["campaign_id_not_found", 404, "not_found", "We couldn't find this booking."],
    [
      "creator_unavailable",
      403,
      "unavailable",
      "Your account can't deliver for this booking right now.",
    ],
  ])("%s is `%s`", async (error, status, reason, message) => {
    replies = [refused(status as number, error)];
    await expect(checkDeliverableForUser(USER, BOOKING, "reel")).resolves.toEqual({
      ok: false,
      reason,
      message,
    });
  });

  it("no user-facing message uses a dash aside", async () => {
    const answers: DeliverableCheck[] = [];
    for (const error of [
      "escrow_not_funded",
      "escrow_refunded",
      "campaign_ended",
      "content_type_quota_reached",
      "campaign_id_not_found",
      "creator_unavailable",
    ]) {
      replies = [refused(409, error)];
      answers.push(await checkDeliverableForUser(USER, BOOKING));
    }
    for (const a of answers) {
      expect(a.ok).toBe(false);
      if (!a.ok) expect(a.message).not.toMatch(/[–—]/);
    }
  });

  it("a relay that keeps failing is an error, not an answer", async () => {
    noTimers();
    replies = [json(503, "x"), json(503, "x"), json(503, "x")];
    await expect(checkDeliverableForUser(USER, BOOKING)).rejects.toThrow(
      "Relay deliverable.check failed",
    );
  });
});

describe("checkDeliverableForUser: a SokoSauti without deliverable.check reads its booking list", () => {
  it("is ok only when the booking says it is funded", async () => {
    replies = [
      refused(400, "unknown_action"),
      bookings({ id: BOOKING, can_upload_deliverables: true }),
      refused(400, "unknown_action"),
      bookings({ id: BOOKING, escrow: { escrow_funded: true } }),
    ];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: true,
      booking: null,
    });
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: true,
      booking: null,
    });
    expect(actions()).toEqual([
      "deliverable.check",
      "bookings.list",
      "deliverable.check",
      "bookings.list",
    ]);
  });

  it("no silent pass: no escrow status is unfunded, a missing booking not_found, no list an error", async () => {
    replies = [refused(400, "unknown_action"), bookings({ id: BOOKING })];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toMatchObject({
      ok: false,
      reason: "unfunded",
    });
    replies = [refused(400, "unknown_action"), bookings({ id: "someone-else" })];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toMatchObject({
      ok: false,
      reason: "not_found",
    });
    replies = [refused(400, "unknown_action"), json(200, { ok: true })];
    // The person reads our sentence; the relay's own words go to the log (user-safe-errors C13).
    await expect(checkDeliverableForUser(USER, BOOKING)).rejects.toThrow(
      "We couldn't load this booking. Try again.",
    );
  });

  it("names refunded and released; any other closed state is `unfunded`", async () => {
    replies = [
      refused(400, "unknown_action"),
      bookings({ id: BOOKING, escrow: { status: "refunded" } }),
      refused(400, "unknown_action"),
      bookings({ id: BOOKING, escrow_status: "disputed" }),
    ];
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toMatchObject({
      ok: false,
      reason: "refunded",
    });
    await expect(checkDeliverableForUser(USER, BOOKING)).resolves.toEqual({
      ok: false,
      reason: "unfunded",
      // The escrow status is a code: logged, not part of the sentence (user-safe-errors C12).
      message: "Uploads are closed for this campaign.",
    });
  });
});

describe("publishDeliverableForUser: a delivery that names no post (an open tab of an older build)", () => {
  it("still refuses an unfunded booking with the check's message, and publishes nothing", async () => {
    replies = [refused(409, "escrow_not_funded")];
    await expect(
      publishDeliverableForUser(USER, { booking_id: BOOKING, content_type: "reel" }),
    ).rejects.toThrow("Brands must fund this campaign before you can upload.");
    expect(actions()).toEqual(["deliverable.check"]);
  });

  it("publishes once the check passes, never with the browser's handles", async () => {
    replies = [checkOk(), json(200, { ok: true })];
    await expect(
      publishDeliverableForUser(USER, {
        booking_id: BOOKING,
        content_type: "reel",
        media_url: "https://elsewhere.test/clip.mp4",
        creator_handle: "someone_else",
        brand_handle: "brand",
      }),
    ).resolves.toEqual({ ok: true });
    expect(actions()).toEqual(["deliverable.check", "deliverable.publish"]);
    const body = sentBodies()[1]!;
    expect(body).not.toHaveProperty("creator_handle");
    expect(body).not.toHaveProperty("brand_handle");
    expect(body).not.toHaveProperty("post_id");
  });
});

describe("publishDeliverableForUser: a delivery that names its post is built from the database", () => {
  const OTHER = "99999999-8888-4777-8666-555555555555";
  const post = (over: Row = {}) => ({
    creator_id: USER,
    type: "Reel",
    cover_url: `${USER}/1-abcde-cover.jpg`,
    media_url: `${USER}/1-fghij-media.mp4`,
    trailer_url: `${USER}/1-fghij-media.mp4`,
    slides: [],
    title: "Sunday market",
    caption: "Sunday market in Nairobi",
    collab_brand: "Kilimo Fresh Ltd",
    ...over,
  });
  /** What the browser sends, with forged URLs, text and handles. */
  const forged = {
    booking_id: BOOKING,
    content_type: "reel" as const,
    post_id: POST,
    media_url: "https://elsewhere.test/clip.mp4",
    thumbnail_url: "https://elsewhere.test/thumb.jpg",
    caption: "Not what was posted",
    title: "Not what was posted",
    creator_handle: "someone_else",
    brand_handle: "brand",
  };
  const published = () => sentBodies().find((b) => b.action === "deliverable.publish")!;

  describe("before migration 0021 (no post_bookings)", () => {
    it("refuses another creator's post, a missing one, and one not made for a brand; publishes nothing", async () => {
      replies = [checkOk(), checkOk(), checkOk()];
      h.post = post({ creator_id: OTHER });
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "This post isn't yours to deliver.",
      );
      h.post = null;
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "This post isn't yours to deliver.",
      );
      h.post = post({ collab_brand: null });
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "This post wasn't made for a brand.",
      );
      expect(actions()).not.toContain("deliverable.publish");
    });

    it("sends the post's own files, title and caption, and the handle from the profile", async () => {
      h.post = post();
      h.profile = { handle: "amina" };
      replies = [checkOk(), json(200, { ok: true })];
      await expect(publishDeliverableForUser(USER, forged)).resolves.toEqual({ ok: true });
      expect(published()).toEqual({
        action: "deliverable.publish",
        external_id: USER,
        booking_id: BOOKING,
        post_id: POST,
        content_type: "reel",
        media_url: `https://cdn.test/${USER}/1-fghij-media.mp4`,
        thumbnail_url: `https://cdn.test/${USER}/1-abcde-cover.jpg`,
        title: "Sunday market",
        caption: "Sunday market in Nairobi",
        creator_handle: "amina",
      });
      expect(h.updates).toEqual([]);
    });

    it("a photo post sends its first photo; a creator with no handle sends none", async () => {
      h.post = post({
        type: "Photo",
        media_url: null,
        trailer_url: null,
        slides: [`${USER}/1-abcde-cover.jpg`, `${USER}/1-klmno-slide.jpg`],
        caption: "",
      });
      h.profile = { handle: null };
      replies = [checkOk(), json(200, { ok: true })];
      await publishDeliverableForUser(USER, { ...forged, content_type: "photo" });
      const body = published();
      expect(body).toMatchObject({
        media_url: `https://cdn.test/${USER}/1-abcde-cover.jpg`,
        thumbnail_url: `https://cdn.test/${USER}/1-abcde-cover.jpg`,
      });
      expect(body).not.toHaveProperty("creator_handle");
      expect(body).not.toHaveProperty("caption");
    });
  });

  describe("a booked post (post_bookings)", () => {
    beforeEach(() => {
      h.post = post();
      h.profile = { handle: "amina" };
    });

    it("is published without asking again (the relay's publish checks), and recorded as delivered", async () => {
      h.bookings = new Map([[POST, bookedRow()]]);
      replies = [
        json(200, {
          ok: true,
          deliverable: { id: "dlv-1", status: "pending_review" },
          duplicate: false,
          replaced: null,
        }),
      ];
      await publishDeliverableForUser(USER, forged);
      expect(actions()).toEqual(["deliverable.publish"]);
      expect(h.updates[0]!.patch).toMatchObject({
        delivery_status: "delivered",
        deliverable_id: "dlv-1",
        review_status: "pending_review",
        attempts: 1,
        last_error: null,
      });
      expect(h.updates[0]!.filters).toEqual([["post_id", POST]]);
    });

    it("a post SokoSauti already holds is a duplicate, and nothing is sent", async () => {
      h.bookings = new Map([
        [POST, bookedRow({ delivery_status: "delivered", deliverable_id: "dlv-1" })],
      ]);
      await expect(publishDeliverableForUser(USER, forged)).resolves.toEqual({
        ok: true,
        duplicate: true,
        deliverable: { id: "dlv-1" },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("a sent-back post it replaced is marked replaced, and stays the creator's (licence v2)", async () => {
      h.bookings = new Map([[POST, bookedRow()]]);
      replies = [
        json(200, {
          ok: true,
          deliverable: { id: "dlv-2", status: "pending_review" },
          replaced: { deliverable_id: "dlv-0", source_post_id: "old-post" },
        }),
      ];
      await publishDeliverableForUser(USER, forged);
      expect(h.updates[1]).toMatchObject({
        patch: { delivery_status: "replaced", review_status: "replaced" },
        filters: [
          ["post_id", "old-post"],
          ["creator_id", USER],
        ],
      });
      // The revision is a new post: the earlier one is only marked replaced. Nothing removes it,
      // releases its files or touches any other table; it stays up, with its label, until the
      // creator deletes it (LICENCE-V2.md, owner point 2).
      expect(h.updates.map((u) => u.table)).toEqual(["post_bookings", "post_bookings"]);
      expect(Object.keys(h.updates[1]!.patch).sort()).toEqual([
        "delivery_status",
        "review_status",
        "updated_at",
      ]);
    });

    it("a refusal leaves it live but not sent, with the reason, and is passed on", async () => {
      h.bookings = new Map([[POST, bookedRow()]]);
      replies = [refused(409, "content_type_quota_reached")];
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "content_type_quota_reached",
      );
      expect(h.updates[0]!.patch).toMatchObject({
        delivery_status: "unsent",
        attempts: 1,
        last_error: "Relay deliverable.publish failed: content_type_quota_reached",
      });
    });

    it("refuses a post bound to another booking, a deleted one, and a refunded booking's; sends nothing", async () => {
      h.bookings = new Map([
        [POST, bookedRow({ booking_id: "77777777-7777-4777-8777-777777777777" })],
      ]);
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "This post was made for another booking.",
      );
      h.bookings = new Map([[POST, bookedRow({ removed_at: "2026-10-30T09:00:00Z" })]]);
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "This post was deleted",
      );
      h.bookings = new Map([[POST, bookedRow({ booking_state: "refunded" })]]);
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "Uploads for this booking are closed.",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("a post made without its row is bound at its first delivery, after SokoSauti confirms the booking", async () => {
      h.bookings = new Map();
      h.rpc = (fn) => {
        if (fn === "bind_booked_post") {
          h.bookings!.set(POST, bookedRow());
          return { data: { post_id: POST, duplicate: false }, error: null };
        }
        return { data: null, error: { code: "PGRST202", message: "no" } };
      };
      replies = [
        checkOk(),
        json(200, { ok: true, deliverable: { id: "dlv-3", status: "pending_review" } }),
      ];
      await publishDeliverableForUser(USER, forged);
      expect(actions()).toEqual(["deliverable.check", "deliverable.publish"]);
      expect(h.rpcs).toEqual([
        {
          fn: "bind_booked_post",
          args: {
            p_post_id: POST,
            p_creator_id: USER,
            p_booking_id: BOOKING,
            p_campaign_code: "SS-66666666",
            p_content_type: "reel",
            p_slots_left: 1,
            p_brand_name: "Kilimo Fresh Ltd",
            p_brand_user_id: "brand-1",
            p_brand_username: "kilimofresh",
            p_brand_logo_url: "https://cdn.test/k.png",
            p_ends_at: "2026-11-30T23:59:59+00:00",
          },
        },
      ]);
      expect(h.updates[0]!.patch).toMatchObject({
        delivery_status: "delivered",
        deliverable_id: "dlv-3",
      });
    });

    it("binding refused for a full format posts nothing to SokoSauti", async () => {
      h.bookings = new Map();
      h.rpc = () => ({ data: null, error: { code: "P0001", message: "type_full" } });
      replies = [checkOk()];
      await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
        "This booking already has every post of this kind it booked.",
      );
      expect(actions()).toEqual(["deliverable.check"]);
    });
  });
});
