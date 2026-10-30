// The brand-ad steps of the 10-minute storage-cleanup pass (AD-SPEC 4.5, owner decision O2): the
// asset.blocked outbox and assets.known, both signed to SokoSauti's /api/public/creators/ads the way
// its verifyCreatorsRequest checks them; the O2 backstop; the request-log prune; and brand.deleted's
// purge of every copy of the brand.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CREATOR_DELETED_KEEP_MS,
  NOTICE_MAX_ATTEMPTS,
  purgeBrandCopies,
  runBrandAdUpkeep,
  sendBlockedNotices,
} from "../../src/lib/brand-ads.server";
import { ASSET, BRAND, SECRET, fakeAds, type FakeAds } from "./fakeAds";

type Row = Record<string, unknown>;
const SOKOSAUTI = "https://sokosauti.test";
const HOUR = 3_600_000;

let f: FakeAds;
let calls: Array<{ url: string; headers: Headers; raw: string; body: Row }>;
let answer: (body: Row) => { status: number; json: Row };

function copy(id: string, over: Row = {}): Row {
  const path = `${BRAND}/${id}/cover-0-00000000.jpg`;
  f.storage.objects["brand-ads"]!.add(path);
  return {
    asset_id: id,
    sokosauti_brand_user_id: BRAND,
    creator_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    creator_deleted_at: null,
    deliverable_id: crypto.randomUUID(),
    media_kind: "image",
    files: [{ role: "cover", index: 0, path, source: "x.jpg" }],
    status: "ready",
    hold_until: null,
    purged_reason: null,
    purged_at: null,
    notice_reason: null,
    notice_report_id: null,
    notice_sent_at: null,
    notice_attempts: 0,
    known_checked_at: null,
    created_at: new Date(Date.now() - 2 * HOUR).toISOString(),
    updated_at: new Date().toISOString(),
    ...over,
  };
}

/** SokoSauti's verifyCreatorsRequest (creatorsSync.ts there): HMAC of `${ts}.${body}`, 5 minutes. */
function verifiedLikeSokoSauti(headers: Headers, raw: string): boolean {
  const ts = headers.get("x-sync-timestamp") ?? "";
  const sig = (headers.get("x-sync-signature") ?? "").replace(/^sha256=/, "");
  if (!ts || Math.abs(Date.now() - Number(ts)) > 5 * 60_000) return false;
  return sig === createHmac("sha256", SECRET).update(`${ts}.${raw}`).digest("hex");
}

beforeEach(() => {
  vi.stubEnv("SOKOSAUTI_SYNC_SECRET", SECRET);
  vi.stubEnv("SOKOSAUTI_SYNC_URL", SOKOSAUTI);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  f = fakeAds();
  calls = [];
  answer = () => ({ status: 200, json: { ok: true } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const raw = String(init.body);
      const body = JSON.parse(raw) as Row;
      calls.push({ url, headers: new Headers(init.headers), raw, body });
      const a = answer(body);
      return new Response(JSON.stringify(a.json), { status: a.status });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the asset.blocked outbox", () => {
  it("sends one signed, bound message per reason and report, and marks them sent", async () => {
    const report = "12121212-1212-4121-8121-121212121212";
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    const c = crypto.randomUUID();
    f.db.seed(
      "brand_ad_copies",
      copy(a, {
        status: "purged",
        notice_reason: "child_safety",
        notice_report_id: report,
        purged_at: "2026-10-30T01:00:00Z",
      }),
      copy(b, {
        status: "purged",
        notice_reason: "child_safety",
        notice_report_id: report,
        purged_at: "2026-10-30T01:00:01Z",
      }),
      copy(c, {
        status: "purged",
        notice_reason: "creator_suspended",
        purged_at: "2026-10-30T01:00:02Z",
      }),
      copy(crypto.randomUUID(), { status: "purged", purged_reason: "brand_deleted" }),
    );
    await expect(sendBlockedNotices(f.admin)).resolves.toEqual({ sent: 3, failed: 0 });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.url).toBe(`${SOKOSAUTI}/api/public/creators/ads`);
      expect(verifiedLikeSokoSauti(call.headers, call.raw)).toBe(true);
      expect(call.body).toMatchObject({
        v: 1,
        route: "/api/public/creators/ads",
        dir: "creators>sokosauti",
        action: "asset.blocked",
      });
      expect(call.body.request_id).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(calls[0]!.body).toMatchObject({
      asset_ids: [a, b],
      reason: "child_safety",
      report_id: report,
    });
    expect(calls[1]!.body).toMatchObject({ asset_ids: [c], reason: "creator_suspended" });
    expect(calls[1]!.body).not.toHaveProperty("report_id");
    expect(calls[0]!.body.request_id).not.toBe(calls[1]!.body.request_id);
    expect(
      f.db
        .rows("brand_ad_copies")
        .filter((r) => r.notice_sent_at)
        .map((r) => r.asset_id),
    ).toEqual([a, b, c]);
    await expect(sendBlockedNotices(f.admin)).resolves.toEqual({ sent: 0, failed: 0 });
  });

  it("counts an attempt when SokoSauti doesn't take it; after the quick tries, once an hour with an alert", async () => {
    answer = () => ({ status: 500, json: { ok: false, error: "server_error" } });
    f.db.seed("brand_ad_copies", copy(ASSET, { status: "purged", notice_reason: "child_safety" }));
    await expect(sendBlockedNotices(f.admin)).resolves.toEqual({ sent: 0, failed: 1 });
    expect(f.db.rows("brand_ad_copies")[0]).toMatchObject({
      notice_attempts: 1,
      notice_sent_at: null,
    });
    // Every quick try used: not again within the hour...
    f.db.rows("brand_ad_copies")[0]!.notice_attempts = NOTICE_MAX_ATTEMPTS;
    calls = [];
    await sendBlockedNotices(f.admin);
    expect(calls).toEqual([]);
    // ...but never given up: an hour on it goes again, and a failure is an alert.
    const alert = vi.spyOn(console, "error").mockImplementation(() => {});
    f.db.rows("brand_ad_copies")[0]!.updated_at = new Date(Date.now() - HOUR - 1000).toISOString();
    await expect(sendBlockedNotices(f.admin)).resolves.toEqual({ sent: 0, failed: 1 });
    expect(calls).toHaveLength(1);
    expect(alert.mock.calls[0]![0]).toMatch(/ALERT asset\.blocked still not taken/);
    answer = () => ({ status: 200, json: { ok: true } });
    f.db.rows("brand_ad_copies")[0]!.updated_at = new Date(Date.now() - HOUR - 1000).toISOString();
    await expect(sendBlockedNotices(f.admin)).resolves.toEqual({ sent: 1, failed: 0 });
    expect(f.db.rows("brand_ad_copies")[0]!.notice_sent_at).toBeTruthy();
    alert.mockRestore();
  });

  it("counts nothing while the sync secret isn't set, and does nothing before 0023", async () => {
    f.db.seed("brand_ad_copies", copy(ASSET, { status: "purged", notice_reason: "moderation" }));
    vi.stubEnv("SOKOSAUTI_SYNC_SECRET", "");
    vi.stubEnv("CREATORS_SYNC_SECRET", "");
    await expect(sendBlockedNotices(f.admin)).resolves.toEqual({ sent: 0, failed: 0 });
    expect(f.db.rows("brand_ad_copies")[0]!.notice_attempts).toBe(0);
    f.missing.add("brand_ad_copies");
    await expect(sendBlockedNotices(f.admin)).resolves.toEqual({ sent: 0, failed: 0 });
    expect(calls).toEqual([]);
  });
});

describe("assets.known, the O2 backstop and the request log", () => {
  it("purges the copies SokoSauti no longer keeps, asking about each at most once an hour", async () => {
    const kept = crypto.randomUUID();
    const young = crypto.randomUUID();
    f.db.seed(
      "brand_ad_copies",
      copy(ASSET),
      copy(kept),
      copy(young, { created_at: new Date(Date.now() - 10 * 60_000).toISOString() }),
    );
    answer = (body) =>
      body.action === "assets.known"
        ? { status: 200, json: { ok: true, unknown: [ASSET, "not-asked"] } }
        : { status: 200, json: { ok: true } };
    const result = await runBrandAdUpkeep(f.admin);
    expect(result.unknown).toBe(1);
    const known = calls.find((c) => c.body.action === "assets.known")!;
    expect(verifiedLikeSokoSauti(known.headers, known.raw)).toBe(true);
    expect((known.body.asset_ids as string[]).sort()).toEqual([ASSET, kept].sort());
    const rows = new Map(f.db.rows("brand_ad_copies").map((r) => [r.asset_id, r]));
    expect(rows.get(ASSET)).toMatchObject({
      status: "purged",
      purged_reason: "unknown_to_sokosauti",
    });
    expect(rows.get(kept)).toMatchObject({ status: "ready" });
    expect(rows.get(kept)!.known_checked_at).toBeTruthy();
    expect(rows.get(young)!.known_checked_at).toBeNull();
    expect(f.storage.objects["brand-ads"]!.has(`${BRAND}/${ASSET}/cover-0-00000000.jpg`)).toBe(
      false,
    );
    calls = [];
    await runBrandAdUpkeep(f.admin);
    expect(calls.filter((c) => c.body.action === "assets.known")).toEqual([]);
  });

  it("leaves a copy under a report hold for the moderator", async () => {
    f.db.seed(
      "brand_ad_copies",
      copy(ASSET, { hold_until: new Date(Date.now() + HOUR).toISOString() }),
    );
    answer = () => ({ status: 200, json: { ok: true, unknown: [ASSET] } });
    expect((await runBrandAdUpkeep(f.admin)).unknown).toBe(0);
    expect(f.db.rows("brand_ad_copies")[0]!.status).toBe("ready");
  });

  it("purges a deleted creator's copies 30 days after the deletion, not before (O2)", async () => {
    const recent = crypto.randomUUID();
    f.db.seed(
      "brand_ad_copies",
      copy(ASSET, {
        creator_id: null,
        creator_deleted_at: new Date(Date.now() - CREATOR_DELETED_KEEP_MS - HOUR).toISOString(),
        known_checked_at: new Date().toISOString(),
      }),
      copy(recent, {
        creator_id: null,
        creator_deleted_at: new Date(Date.now() - CREATOR_DELETED_KEEP_MS + HOUR).toISOString(),
        known_checked_at: new Date().toISOString(),
      }),
    );
    expect((await runBrandAdUpkeep(f.admin)).creatorDeleted).toBe(1);
    const rows = new Map(f.db.rows("brand_ad_copies").map((r) => [r.asset_id, r]));
    expect(rows.get(ASSET)).toMatchObject({ status: "purged", purged_reason: "creator_deleted" });
    expect(rows.get(recent)).toMatchObject({ status: "ready" });
  });

  it("deletes request ids older than a day", async () => {
    f.db.seed(
      "sync_request_log",
      {
        request_id: "old",
        route: "/api/public/sokosauti/ads",
        received_at: new Date(Date.now() - 25 * HOUR).toISOString(),
      },
      {
        request_id: "new",
        route: "/api/public/sokosauti/ads",
        received_at: new Date().toISOString(),
      },
    );
    await runBrandAdUpkeep(f.admin);
    expect(f.db.rows("sync_request_log").map((r) => r.request_id)).toEqual(["new"]);
  });

  it("before 0023 every step finds nothing and asks SokoSauti nothing", async () => {
    f.missing.add("brand_ad_copies").add("sync_request_log");
    await expect(runBrandAdUpkeep(f.admin)).resolves.toEqual({
      noticesSent: 0,
      noticesFailed: 0,
      unknown: 0,
      creatorDeleted: 0,
    });
    expect(calls).toEqual([]);
  });
});

describe("brand.deleted's purge", () => {
  it("purges every live copy of the brand (brand_account_deleted) and leaves a held one", async () => {
    const held = crypto.randomUUID();
    const other = crypto.randomUUID();
    f.db.seed(
      "brand_ad_copies",
      copy(ASSET),
      copy(held, { hold_until: new Date(Date.now() + HOUR).toISOString() }),
      copy(other, { sokosauti_brand_user_id: "c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2" }),
    );
    await expect(purgeBrandCopies(f.admin, BRAND)).resolves.toEqual({ purged: 1, held: 1 });
    const rows = new Map(f.db.rows("brand_ad_copies").map((r) => [r.asset_id, r]));
    expect(rows.get(ASSET)).toMatchObject({
      status: "purged",
      purged_reason: "brand_account_deleted",
    });
    expect(rows.get(held)!.status).toBe("ready");
    expect(rows.get(other)!.status).toBe("ready");
    await expect(purgeBrandCopies(f.admin, BRAND)).resolves.toEqual({ purged: 0, held: 1 });
  });

  it("does nothing before 0023, and throws on any other failure so SokoSauti retries", async () => {
    f.missing.add("brand_ad_copies");
    await expect(purgeBrandCopies(f.admin, BRAND)).resolves.toEqual({ purged: 0, held: 0 });
    f.missing.clear();
    f.db.seed("brand_ad_copies", copy(ASSET));
    f.db.rpcs["purge_brand_ad_copy"] = () => ({ data: null, error: { message: "db down" } });
    await expect(purgeBrandCopies(f.admin, BRAND)).rejects.toMatchObject({ message: "db down" });
  });
});
