// POST /api/public/sokosauti/ads (AD-SPEC 4.1 and 4.3): the contract with SokoSauti. Requests are
// signed exactly as SokoSauti's callCreators signs them (fakeAds.ts), and every answer is one
// SokoSauti's copyAnswer, purgeAssets, previewAssets and reconcileAssets read (adAssets.ts there).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { continueCopies, handleSokoSautiAds, type AdsDeps } from "../../src/lib/brand-ads.server";
import {
  ASSET,
  BOOKING,
  BRAND,
  CREATOR,
  DELIVERABLE,
  OTHER_CREATOR,
  POST,
  SECRET,
  fakeAds,
  saveBody,
  signedRequest,
  sokosautiEnvelope,
  type FakeAds,
} from "./fakeAds";

let f: FakeAds;
let reconciled: string[];
let suspended: Set<string>;
let getDeps: ReturnType<typeof vi.fn>;

/** bookings.list as the Collabs reconcile reads it: P7's deliverable with this review status. */
const listing = (status = "approved", deliverable = DELIVERABLE) => ({
  ok: true,
  bookings: [
    {
      id: BOOKING,
      delivered_posts: [{ deliverable_id: deliverable, source_post_id: POST, status }],
    },
  ],
});

function deps(over: Partial<AdsDeps> = {}): () => Promise<AdsDeps> {
  getDeps = vi.fn(async () => ({
    admin: f.admin,
    suspended: async (ids: string[]) => new Set(ids.filter((id) => suspended.has(id))),
    reconcile: async (id: string) => {
      reconciled.push(id);
      return listing();
    },
    ...over,
  }));
  return getDeps as unknown as () => Promise<AdsDeps>;
}

async function send(
  action: string,
  fields: Record<string, unknown> = {},
  over: Partial<AdsDeps> = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await handleSokoSautiAds(
    signedRequest(sokosautiEnvelope(action, fields)),
    deps(over),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.stubEnv("SOKOSAUTI_SYNC_SECRET", SECRET);
  f = fakeAds();
  reconciled = [];
  suspended = new Set();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the signature, the envelope and replays", () => {
  it("accepts a request signed the way SokoSauti signs it", async () => {
    const { status, body } = await send("assets.status", { asset_ids: [ASSET] });
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, status: { [ASSET]: "absent" } });
  });

  it("refuses the same request id a second time (409 replayed), and takes a new one", async () => {
    const envelope = sokosautiEnvelope("assets.status", { asset_ids: [ASSET] });
    const first = await handleSokoSautiAds(signedRequest(envelope), deps());
    expect(first.status).toBe(200);
    const again = await handleSokoSautiAds(signedRequest(envelope), deps());
    expect(again.status).toBe(409);
    await expect(again.json()).resolves.toEqual({ ok: false, error: "replayed" });
    expect((await send("assets.status", { asset_ids: [ASSET] })).status).toBe(200);
    expect(f.db.rows("sync_request_log")).toHaveLength(2);
    expect(f.db.rows("sync_request_log")[0]).toMatchObject({
      request_id: envelope.request_id,
      route: "/api/public/sokosauti/ads",
    });
  });

  it.each([
    ["a signature made with another secret", { secret: "not-the-secret" }],
    ["no signature at all", { signature: null }],
    ["a signature of another body", { signature: `sha256=${"0".repeat(64)}` }],
    ["a timestamp 6 minutes old", { timestamp: Date.now() - 6 * 60_000 }],
    ["a timestamp 6 minutes ahead", { timestamp: Date.now() + 6 * 60_000 }],
    ["a timestamp in seconds", { timestamp: Math.floor(Date.now() / 1000) }],
  ])("refuses %s with 401 and never reaches the database", async (_label, opts) => {
    const res = await handleSokoSautiAds(
      signedRequest(sokosautiEnvelope("assets.status", { asset_ids: [ASSET] }), opts),
      deps(),
    );
    expect(res.status).toBe(401);
    expect(getDeps).not.toHaveBeenCalled();
  });

  it("refuses a body changed after it was signed", async () => {
    const envelope = sokosautiEnvelope("assets.status", { asset_ids: [ASSET] });
    const signed = signedRequest(envelope);
    const tampered = new Request(signed.url, {
      method: "POST",
      headers: signed.headers,
      body: JSON.stringify({ ...envelope, asset_ids: [] }),
    });
    expect((await handleSokoSautiAds(tampered, deps())).status).toBe(401);
  });

  it("answers 503 when the sync secret isn't set", async () => {
    vi.stubEnv("SOKOSAUTI_SYNC_SECRET", "");
    vi.stubEnv("CREATORS_SYNC_SECRET", "");
    const res = await handleSokoSautiAds(
      signedRequest(sokosautiEnvelope("assets.status", { asset_ids: [] })),
      deps(),
    );
    expect(res.status).toBe(503);
  });

  it.each([
    ["another route", { route: "/api/public/creators/ads" }],
    ["the other direction", { dir: "creators>sokosauti" }],
    ["another envelope version", { v: 2 }],
    ["no route", { route: undefined }],
  ])("refuses a body meant for %s (400 wrong_route)", async (_label, over) => {
    const res = await handleSokoSautiAds(
      signedRequest(sokosautiEnvelope("assets.status", { asset_ids: [ASSET] }, over)),
      deps(),
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ ok: false, error: "wrong_route" });
    expect(f.db.rows("sync_request_log")).toHaveLength(0);
  });

  it.each(["ads.changed", "ads.active", "asset.blocked", "booking.update_status", ""])(
    "answers an action it doesn't know (%j) with 400 unknown_action, never a silent 200",
    async (action) => {
      const { status, body } = await send(action, { asset_ids: [ASSET] });
      expect(status).toBe(400);
      expect(body).toEqual({ ok: false, error: "unknown_action" });
      expect(f.db.rows("sync_request_log")).toHaveLength(0);
    },
  );

  it("refuses a missing request id, a body that isn't an object and a bad payload", async () => {
    const noId = await handleSokoSautiAds(
      signedRequest(sokosautiEnvelope("assets.status", { asset_ids: [] }, { request_id: "x" })),
      deps(),
    );
    expect(noId.status).toBe(400);
    await expect(noId.json()).resolves.toEqual({ ok: false, error: "invalid_request_id" });
    expect((await handleSokoSautiAds(signedRequest("[1,2]"), deps())).status).toBe(400);
    expect((await handleSokoSautiAds(signedRequest("not json"), deps())).status).toBe(400);
    const bad = await send("assets.status", { asset_ids: ["not-a-uuid"] });
    expect(bad).toEqual({ status: 400, body: { ok: false, error: "invalid_payload" } });
    const tooMany = await send("asset.preview", {
      asset_ids: Array.from({ length: 61 }, () => crypto.randomUUID()),
    });
    expect(tooMany.status).toBe(400);
  });

  it("before migration 0023 answers 404 not_ready, which SokoSauti waits on without an attempt", async () => {
    f.missing.add("sync_request_log").add("brand_ad_copies");
    const { status, body } = await send("asset.save", saveBody());
    expect(status).toBe(404);
    expect(body).toEqual({ ok: false, error: "not_ready" });
    expect(f.storage.copies).toEqual([]);
  });
});

describe("asset.save", () => {
  it("copies the booked post's files into brand-ads and answers ready with them", async () => {
    const { status, body } = await send("asset.save", saveBody());
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "ready", media_kind: "video" });
    const files = body.files as Array<{ role: string; index: number; path: string }>;
    // The normalised trailer is the media itself: copied once.
    expect(files.map((x) => x.role)).toEqual(["cover", "media"]);
    for (const x of files) {
      expect(x.path.startsWith(`${BRAND}/${ASSET}/`)).toBe(true);
      expect(x.path.length).toBeLessThanOrEqual(300);
      expect(x).not.toHaveProperty("source");
    }
    expect(files[1]!.path).toMatch(new RegExp(`^${BRAND}/${ASSET}/media-0-[0-9a-f]{8}\\.mp4$`));
    expect(f.storage.copies.map((c) => [c.from, c.bucket])).toEqual([
      [`creator-media/${CREATOR}/7-cover.jpg`, "brand-ads"],
      [`creator-media/${CREATOR}/7-norm.mp4`, "brand-ads"],
    ]);
    expect(f.db.rows("brand_ad_copies")[0]).toMatchObject({
      asset_id: ASSET,
      status: "ready",
      creator_id: CREATOR,
      source_post_id: POST,
    });
  });

  it("is idempotent: a retry answers the same files and copies nothing again", async () => {
    const first = await send("asset.save", saveBody());
    const copies = f.storage.copies.length;
    const again = await send("asset.save", saveBody());
    expect(again).toEqual(first);
    expect(f.storage.copies).toHaveLength(copies);
  });

  it("counts a copy that already exists as done", async () => {
    f.storage.hang.add(`${CREATOR}/7-norm.mp4`);
    const first = await send("asset.save", saveBody(), { saveBudgetMs: 50 });
    expect(first.body).toEqual({ ok: true, status: "copying" });
    f.storage.hang.clear();
    f.storage.objects["brand-ads"]!.add(
      (f.db.rows("brand_ad_copies")[0]!.files as Array<{ path: string }>)[1]!.path,
    );
    const second = await send("asset.save", saveBody());
    expect(second.body).toMatchObject({ ok: true, status: "ready" });
  });

  it("answers copying within its budget and the cron finishes the copy", async () => {
    f.storage.hang.add(`${CREATOR}/7-norm.mp4`);
    const started = Date.now();
    const { status, body } = await send("asset.save", saveBody(), { saveBudgetMs: 80 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, status: "copying" });
    expect(f.db.rows("brand_ad_copies")[0]!.status).toBe("copying");
    f.storage.hang.clear();
    await expect(continueCopies(f.admin, 1_000)).resolves.toEqual({
      ready: 1,
      copying: 0,
      failed: 0,
    });
    expect(f.db.rows("brand_ad_copies")[0]!.status).toBe("ready");
    expect((await send("asset.save", saveBody())).body).toMatchObject({ status: "ready" });
  });

  it("answers files_gone when a source file is gone, and keeps nothing", async () => {
    f.storage.objects["creator-media"]!.delete(`${CREATOR}/7-norm.mp4`);
    const { status, body } = await send("asset.save", saveBody());
    expect(status).toBe(409);
    expect(body).toEqual({ ok: false, error: "files_gone" });
    const row = f.db.rows("brand_ad_copies")[0]!;
    expect(row).toMatchObject({ status: "failed", files: [] });
    // Every planned file is queued for removal (the cover was copied; the video never landed).
    expect(f.db.rows("storage_cleanup_queue").map((q) => q.bucket_id)).toEqual([
      "brand-ads",
      "brand-ads",
    ]);
  });

  describe("a delivered post with no post_bookings row yet (delivered before 0021, not bound)", () => {
    const P8 = "00000000-0000-4000-8000-000000000008";
    const bindP8 = () =>
      f.db.rows("post_bookings").push({
        ...f.db.rows("post_bookings")[0]!,
        post_id: P8,
        deliverable_id: null,
      });

    it("binds it with the creator's Collabs reconcile, then copies it", async () => {
      f.db.rows("posts").push({ id: P8, creator_id: CREATOR });
      const { status, body } = await send("asset.save", saveBody({ source_post_id: P8 }), {
        reconcile: async (id) => {
          reconciled.push(id);
          bindP8();
        },
      });
      expect(status).toBe(200);
      expect(body).toMatchObject({ ok: true, status: "ready", media_kind: "video" });
      expect(reconciled).toEqual([CREATOR]);
      expect(f.db.rows("brand_ad_copies")[0]).toMatchObject({ source_post_id: P8 });
    });

    it("answers copying while SokoSauti can't be asked, so it asks again; nothing is planned", async () => {
      f.db.rows("posts").push({ id: P8, creator_id: CREATOR });
      const { status, body } = await send("asset.save", saveBody({ source_post_id: P8 }), {
        reconcile: async () => {
          throw new Error("Relay bookings.list failed: HTTP 503");
        },
      });
      expect(status).toBe(200);
      expect(body).toEqual({ ok: true, status: "copying" });
      expect(f.db.rows("brand_ad_copies")).toEqual([]);
      // Bound by the next Collabs visit: the next asset.save copies it.
      bindP8();
      expect((await send("asset.save", saveBody({ source_post_id: P8 }))).body).toMatchObject({
        status: "ready",
      });
    });

    it("a post that is gone is copied from the paths SokoSauti holds, when it sends them", async () => {
      f.storage.objects["creator-media"]!.add(`${CREATOR}/8.mp4`).add(`${CREATOR}/8-cover.jpg`);
      const { status, body } = await send(
        "asset.save",
        saveBody({
          source_post_id: P8,
          legacy_paths: [`${CREATOR}/8.mp4`, `${CREATOR}/8-cover.jpg`],
        }),
      );
      expect(status).toBe(200);
      expect(body).toMatchObject({ status: "ready", media_kind: "video" });
      expect(f.db.rows("brand_ad_copies")[0]).toMatchObject({ source_post_id: null });
      // Without them it stays not_a_booked_post.
      const other = await send(
        "asset.save",
        saveBody({
          asset_id: crypto.randomUUID(),
          deliverable_id: crypto.randomUUID(),
          source_post_id: "00000000-0000-4000-8000-000000000009",
        }),
      );
      expect(other).toEqual({ status: 409, body: { ok: false, error: "not_a_booked_post" } });
    });
  });

  it.each([
    ["no booked post", { source_post_id: "00000000-0000-4000-8000-000000000099" }],
    ["another creator", { creator_external_id: OTHER_CREATOR }],
    ["another booking", { booking_id: "22222222-2222-4222-8222-222222222222" }],
    ["another deliverable", { deliverable_id: "d8d8d8d8-d8d8-4d8d-8d8d-d8d8d8d8d8d8" }],
    ["another brand", { brand_user_id: "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2" }],
    ["no creator", { creator_external_id: null }],
  ])("refuses %s with 409 not_a_booked_post and copies nothing", async (_label, over) => {
    const { status, body } = await send("asset.save", saveBody(over));
    expect(status).toBe(409);
    expect(body).toEqual({ ok: false, error: "not_a_booked_post" });
    expect(f.storage.copies).toEqual([]);
  });

  it("refuses a post a moderator removed (409 moderated), saying when it was for child safety", async () => {
    f.db.rows("post_bookings")[0]!.removed_reason = "moderation";
    expect((await send("asset.save", saveBody())).body).toEqual({ ok: false, error: "moderated" });
    f.db.rows("post_bookings")[0]!.removed_reason = "child_safety";
    expect((await send("asset.save", saveBody())).body).toEqual({
      ok: false,
      error: "moderated",
      child_safety: true,
    });
  });

  describe("only a version the brand approved (licence v2)", () => {
    it("never copies a version the brand sent back, replaced, withdrawn or still in review: 409 not_approved", async () => {
      for (const review of [
        "revision_requested",
        "replaced",
        "withdrawn",
        "pending_review",
        "none",
      ]) {
        f.db.rows("post_bookings")[0]!.review_status = review;
        reconciled = [];
        const { status, body } = await send("asset.save", saveBody(), {
          reconcile: async (id) => {
            reconciled.push(id);
            return listing(review);
          },
        });
        expect([review, status, body]).toEqual([review, 409, { ok: false, error: "not_approved" }]);
        // The Collabs reconcile was asked first, in case the approval hadn't reached this app.
        expect(reconciled).toEqual([CREATOR]);
      }
      expect(f.storage.copies).toEqual([]);
      expect(f.db.rows("brand_ad_copies")).toEqual([]);
    });

    it("a row still in review here that the brand approved: the reconcile brings it up, then it copies", async () => {
      f.db.rows("post_bookings")[0]!.review_status = "pending_review";
      const { status, body } = await send("asset.save", saveBody(), {
        reconcile: async (id) => {
          reconciled.push(id);
          f.db.rows("post_bookings")[0]!.review_status = "approved";
          return listing();
        },
      });
      expect(status).toBe(200);
      expect(body).toMatchObject({ ok: true, status: "ready" });
      expect(reconciled).toEqual([CREATOR]);
      // An approved row is copied without asking SokoSauti again.
      reconciled = [];
      await send("asset.save", saveBody({ asset_id: crypto.randomUUID() }));
      expect(reconciled).toEqual([]);
    });

    it("answers copying while SokoSauti can't be asked, so it asks again; nothing is copied", async () => {
      f.db.rows("post_bookings")[0]!.review_status = "pending_review";
      for (const reconcile of [
        async () => {
          throw new Error("Relay bookings.list failed: HTTP 503");
        },
        () => new Promise<never>(() => {}),
      ]) {
        const { status, body } = await send("asset.save", saveBody(), {
          reconcile,
          saveBudgetMs: 80,
        });
        expect([status, body]).toEqual([200, { ok: true, status: "copying" }]);
      }
      expect(f.storage.copies).toEqual([]);
      expect(f.db.rows("brand_ad_copies")).toEqual([]);
    });

    it("a legacy delivery is copied only when bookings.list lists it approved for the booking", async () => {
      f.storage.objects["creator-media"]!.add(`${CREATOR}/old.mp4`).add(`${CREATOR}/old.jpg`);
      const legacy = saveBody({
        source_post_id: null,
        legacy_paths: [`${CREATOR}/old.mp4`, `${CREATOR}/old.jpg`],
      });
      for (const answer of [
        listing("revision_requested"),
        listing("approved", crypto.randomUUID()),
        { ok: true, bookings: [] },
        { ok: true },
      ]) {
        const { status, body } = await send("asset.save", legacy, {
          reconcile: async () => answer,
        });
        expect([status, body]).toEqual([409, { ok: false, error: "not_approved" }]);
      }
      const down = await send("asset.save", legacy, {
        reconcile: async () => {
          throw new Error("Relay bookings.list failed: HTTP 503");
        },
      });
      expect(down.body).toEqual({ ok: true, status: "copying" });
      expect(f.storage.copies).toEqual([]);
      const launched = await send("asset.save", legacy, {
        reconcile: async () => listing("launched"),
      });
      expect(launched.body).toMatchObject({ ok: true, status: "ready" });
    });
  });

  it("copies a post the creator deleted after approval (the licence survives the delete)", async () => {
    f.db.rows("post_bookings")[0]!.removed_reason = "creator";
    expect((await send("asset.save", saveBody())).body).toMatchObject({ status: "ready" });
  });

  it("refuses a suspended creator (409 creator_suspended), and 500 when that can't be checked", async () => {
    suspended.add(CREATOR);
    expect((await send("asset.save", saveBody())).body).toEqual({
      ok: false,
      error: "creator_suspended",
    });
    const unknown = await send("asset.save", saveBody(), {
      suspended: async () => {
        throw new Error("db down");
      },
    });
    expect(unknown.status).toBe(500);
    expect(f.storage.copies).toEqual([]);
  });

  it("never brings a purged copy back, and says why it went", async () => {
    await send("asset.save", saveBody());
    f.db.rows("brand_ad_copies")[0]!.status = "purged";
    f.db.rows("brand_ad_copies")[0]!.purged_reason = "moderation";
    expect((await send("asset.save", saveBody())).body).toEqual({ ok: false, error: "moderated" });
    f.db.rows("brand_ad_copies")[0]!.purged_reason = "child_safety";
    expect((await send("asset.save", saveBody())).body).toEqual({
      ok: false,
      error: "moderated",
      child_safety: true,
    });
    f.db.rows("brand_ad_copies")[0]!.purged_reason = "creator_suspended";
    expect((await send("asset.save", saveBody())).body).toEqual({
      ok: false,
      error: "creator_suspended",
    });
    f.db.rows("brand_ad_copies")[0]!.purged_reason = "brand_deleted";
    expect((await send("asset.save", saveBody())).body).toEqual({ ok: false, error: "files_gone" });
  });

  it("answers a ready copy after the creator deleted their account (O2)", async () => {
    await send("asset.save", saveBody());
    f.db.tables.post_bookings = [];
    Object.assign(f.db.rows("brand_ad_copies")[0]!, {
      creator_id: null,
      creator_deleted_at: new Date().toISOString(),
    });
    expect((await send("asset.save", saveBody())).body).toMatchObject({ status: "ready" });
  });

  it("copies a legacy delivery's paths in the creator's folder, and refuses any outside it", async () => {
    f.storage.objects["creator-media"]!.add(`${CREATOR}/old.mp4`).add(`${CREATOR}/old.jpg`);
    const outside = await send(
      "asset.save",
      saveBody({
        source_post_id: null,
        legacy_paths: [`${OTHER_CREATOR}/x.mp4`, `${CREATOR}/../x.jpg`],
      }),
    );
    expect(outside.body).toEqual({ ok: false, error: "not_a_booked_post" });
    const legacy = await send(
      "asset.save",
      saveBody({
        source_post_id: null,
        legacy_paths: [`${CREATOR}/old.mp4`, `${CREATOR}/old.jpg`],
      }),
    );
    expect(legacy.body).toMatchObject({ ok: true, status: "ready", media_kind: "video" });
    expect((legacy.body.files as Array<{ role: string }>).map((x) => x.role)).toEqual([
      "cover",
      "media",
    ]);
  });
});

describe("asset.delete, asset.preview, assets.status and collab.changed", () => {
  it("asset.delete purges the copy, removes its files at once and answers purged; absent when unknown", async () => {
    await send("asset.save", saveBody());
    const paths = (f.db.rows("brand_ad_copies")[0]!.files as Array<{ path: string }>).map(
      (x) => x.path,
    );
    const { status, body } = await send("asset.delete", {
      asset_id: ASSET,
      reason: "brand_deleted",
    });
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, status: "purged" });
    expect(f.db.rows("brand_ad_copies")[0]).toMatchObject({
      status: "purged",
      purged_reason: "brand_deleted",
      notice_reason: null,
    });
    expect(f.storage.removed).toEqual([{ bucket: "brand-ads", paths }]);
    expect(f.storage.objects["brand-ads"]!.size).toBe(0);
    expect(f.db.rows("storage_cleanup_queue")).toEqual([]);
    expect((await send("asset.delete", { asset_id: ASSET, reason: "admin" })).body).toEqual({
      ok: true,
      status: "purged",
    });
    expect(
      (await send("asset.delete", { asset_id: crypto.randomUUID(), reason: "expired" })).body,
    ).toEqual({ ok: true, status: "absent" });
  });

  it("a copy that lands after its purge (asset.save stopped waiting) is still removed by the cleanup worker", async () => {
    // The video's storage.copy goes on after asset.save's budget and lands after the brand deleted it.
    let land: () => void = () => {};
    const landed = new Promise<void>((resolve) => (land = resolve));
    const api = f.admin.storage as unknown as { from: (b: string) => Record<string, unknown> };
    const from = api.from.bind(api);
    api.from = (bucket: string) => {
      const b = from(bucket);
      const copy = b.copy as (src: string, to: string, o: unknown) => Promise<unknown>;
      return {
        ...b,
        copy: async (src: string, to: string, o: unknown) => {
          if (src.endsWith("7-norm.mp4")) await landed;
          return copy(src, to, o);
        },
      };
    };
    const save = await send("asset.save", saveBody(), { saveBudgetMs: 50 });
    expect(save.body).toEqual({ ok: true, status: "copying" });
    const plan = (f.db.rows("brand_ad_copies")[0]!.files as Array<{ path: string }>).map(
      (x) => x.path,
    );
    expect((await send("asset.delete", { asset_id: ASSET, reason: "brand_deleted" })).body).toEqual(
      {
        ok: true,
        status: "purged",
      },
    );
    land();
    await new Promise((r) => setTimeout(r, 0));
    const late = [...f.storage.objects["brand-ads"]!];
    expect(late).toHaveLength(1);
    expect(late[0]).toMatch(new RegExp(`^${BRAND}/${ASSET}/media-0-[0-9a-f]{8}\\.mp4$`));
    // removeNow took what was there and left the copying copy's rows queued an hour on.
    const queued = f.db.rows("storage_cleanup_queue");
    expect(queued.map((q) => q.path).sort()).toEqual([...plan].sort());
    expect(plan).toContain(late[0]);
    expect(
      queued.every((q) => Date.parse(String(q.next_attempt_at)) > Date.now() + 3_000_000),
    ).toBe(true);
    await expect(continueCopies(f.admin, 1_000)).resolves.toEqual({
      ready: 0,
      copying: 0,
      failed: 0,
    });
    // An hour later the worker's pass removes the late file and empties the queue.
    for (const q of queued) q.next_attempt_at = new Date(Date.now() - 1_000).toISOString();
    const { runStorageCleanup } = await import("../../src/lib/storage-cleanup.server");
    const pass = await runStorageCleanup(f.admin);
    expect(pass.removed).toBe(queued.length);
    expect(f.storage.objects["brand-ads"]!.size).toBe(0);
    expect(f.db.rows("storage_cleanup_queue")).toEqual([]);
  });

  it("asset.delete answers 409 held_for_report while a report holds the copy", async () => {
    await send("asset.save", saveBody());
    f.db.rows("brand_ad_copies")[0]!.hold_until = new Date(Date.now() + 86_400_000).toISOString();
    const { status, body } = await send("asset.delete", {
      asset_id: ASSET,
      reason: "brand_deleted",
    });
    expect(status).toBe(409);
    expect(body).toEqual({ ok: false, error: "held_for_report" });
    expect(f.db.rows("brand_ad_copies")[0]!.status).toBe("ready");
  });

  it("asset.delete refuses a reason SokoSauti never sends", async () => {
    expect((await send("asset.delete", { asset_id: ASSET, reason: "moderation" })).status).toBe(
      400,
    );
  });

  it("asset.preview signs every file for 600 s with the cover as the poster; purged ids are missing", async () => {
    await send("asset.save", saveBody());
    const gone = crypto.randomUUID();
    const { status, body } = await send("asset.preview", { asset_ids: [ASSET, gone] });
    expect(status).toBe(200);
    const assets = body.assets as Record<
      string,
      { poster: string; files: Array<{ role: string; url: string }> }
    >;
    expect(Object.keys(assets)).toEqual([ASSET]);
    expect(assets[ASSET]!.poster).toMatch(/^https:\/\/.*\/brand-ads\/.*cover-0-.*\?expires=600$/);
    expect(assets[ASSET]!.files.map((x) => x.role)).toEqual(["cover", "media"]);
    for (const x of assets[ASSET]!.files) expect(x.url.startsWith("https://")).toBe(true);
    const posters = await send("asset.preview", { asset_ids: [ASSET], poster_only: true });
    expect((posters.body.assets as Record<string, { files: unknown[] }>)[ASSET]!.files).toEqual([]);
    await send("asset.delete", { asset_id: ASSET, reason: "brand_deleted" });
    expect((await send("asset.preview", { asset_ids: [ASSET] })).body).toEqual({
      ok: true,
      assets: {},
    });
  });

  it("assets.status names each copy's state, absent for an unknown one", async () => {
    await send("asset.save", saveBody());
    const other = crypto.randomUUID();
    expect((await send("assets.status", { asset_ids: [ASSET, other] })).body).toEqual({
      ok: true,
      status: { [ASSET]: "ready", [other]: "absent" },
    });
  });

  it("collab.changed runs the Collabs reconcile for a creator here, and skips an unknown one", async () => {
    expect((await send("collab.changed", { creator_external_id: CREATOR })).body).toEqual({
      ok: true,
    });
    expect(reconciled).toEqual([CREATOR]);
    const unknown = await send("collab.changed", { creator_external_id: crypto.randomUUID() });
    expect(unknown.body).toEqual({ ok: true, skipped: "unknown_creator" });
    expect(reconciled).toEqual([CREATOR]);
  });

  it("collab.changed answers 200 when the reconcile fails (it carries no state)", async () => {
    const res = await send(
      "collab.changed",
      { creator_external_id: CREATOR },
      {
        reconcile: async () => {
          throw new Error("relay down");
        },
      },
    );
    expect(res).toEqual({ status: 200, body: { ok: true } });
  });
});
