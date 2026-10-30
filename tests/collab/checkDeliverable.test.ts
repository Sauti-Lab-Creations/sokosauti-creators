// checkDeliverableForUser (src/lib/collab.server.ts), behind the create flow's checkDeliverable: the
// funding check that publishDeliverable has always made, as an answer. The webhook's pushed escrow
// state is read first, then the relay's booking list. A definite "no" comes back with a reason; a
// relay that keeps failing is still an error. publishDeliverable keeps refusing on the same check.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  escrow: null as { escrow_status: string } | null,
  /** The posts row a delivery names, as the database has it. */
  post: null as Record<string, unknown> | null,
  profile: null as { handle: string | null } | null,
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const row = () => (table === "posts" ? h.post : table === "profiles" ? h.profile : h.escrow);
      const b = {
        select: () => b,
        or: () => b,
        eq: () => b,
        limit: () => b,
        maybeSingle: async () => ({ data: row(), error: null }),
      };
      return b;
    },
    storage: {
      from: () => ({
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
      }),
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
  h.post = null;
  h.profile = null;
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

describe("publishDeliverableForUser: a delivery that names its post is built from the database", () => {
  const POST = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const OTHER = "99999999-8888-4777-8666-555555555555";
  const post = (over: Record<string, unknown> = {}) => ({
    creator_id: USER,
    type: "Reel",
    cover_url: `${USER}/1-abcde-cover.jpg`,
    media_url: `${USER}/1-fghij-media.mp4`,
    trailer_url: `${USER}/1-fghij-media.mp4`,
    slides: [],
    title: "Sunday market",
    caption: "Sunday market in Nairobi",
    collab_brand: "Safaricom",
    ...over,
  });
  /** What the browser sends, with forged URLs, text and handles. */
  const forged = {
    booking_id: BOOKING,
    content_type: "reel",
    post_id: POST,
    media_url: "https://elsewhere.test/clip.mp4",
    thumbnail_url: "https://elsewhere.test/thumb.jpg",
    caption: "Not what was posted",
    title: "Not what was posted",
    creator_handle: "someone_else",
    brand_handle: "brand",
  };
  const sent = () =>
    JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as Record<string, unknown>;

  beforeEach(() => {
    h.escrow = { escrow_status: "funded" };
  });

  it("refuses another creator's post, and publishes nothing", async () => {
    h.post = post({ creator_id: OTHER });
    await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
      "This post isn't yours to deliver.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a post that doesn't exist, or wasn't made for a brand", async () => {
    h.post = null;
    await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
      "This post isn't yours to deliver.",
    );
    h.post = post({ collab_brand: null });
    await expect(publishDeliverableForUser(USER, forged)).rejects.toThrow(
      "This post wasn't made for a brand.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the post's own files, title and caption, and the handle from the profile", async () => {
    h.post = post();
    h.profile = { handle: "amina" };
    replies = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await expect(publishDeliverableForUser(USER, forged)).resolves.toEqual({ ok: true });
    expect(sent()).toEqual({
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
    replies = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    await publishDeliverableForUser(USER, { ...forged, content_type: "photo" });
    const body = sent();
    expect(body).toMatchObject({
      media_url: `https://cdn.test/${USER}/1-abcde-cover.jpg`,
      thumbnail_url: `https://cdn.test/${USER}/1-abcde-cover.jpg`,
    });
    expect(body).not.toHaveProperty("creator_handle");
    expect(body).not.toHaveProperty("caption");
  });

  it("a delivery that names no post never carries the browser's handles", async () => {
    replies = [{ status: 200, body: JSON.stringify({ ok: true }) }];
    const { post_id: _post, ...legacy } = forged;
    await publishDeliverableForUser(USER, legacy);
    const body = sent();
    expect(body).not.toHaveProperty("creator_handle");
    expect(body).not.toHaveProperty("brand_handle");
    expect(body).not.toHaveProperty("post_id");
    expect(body).toMatchObject({ media_url: "https://elsewhere.test/clip.mp4" });
  });
});
