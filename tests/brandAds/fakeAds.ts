// An in-memory stand-in for migration 0023 (brand_ad_copies and its functions) and for the two
// storage buckets a brand's copy moves between, on top of the billing suites' FakeDb. The SQL itself
// is proven on PostgreSQL by scripts/verify-0023; this keeps the same answers so the server code can
// be exercised end to end.
import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { FakeDb } from "../billing/fakes";

type Row = Record<string, unknown>;

export const SECRET = "x-sync-test-secret";
export const CREATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const OTHER_CREATOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const BRAND = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
export const BOOKING = "11111111-1111-4111-8111-111111111111";
export const POST = "00000000-0000-4000-8000-000000000007";
export const DELIVERABLE = "d7d7d7d7-d7d7-4d7d-8d7d-d7d7d7d7d7d7";
export const ASSET = "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7";

export interface FakeStorage {
  objects: Record<string, Set<string>>;
  copies: Array<{ from: string; to: string; bucket: string }>;
  removed: Array<{ bucket: string; paths: string[] }>;
  /** Copies that never answer (a 500 MB video slower than the budget). */
  hang: Set<string>;
  /** Copies that fail with a storage error. */
  fail: Set<string>;
}

export interface FakeAds {
  db: FakeDb;
  admin: SupabaseClient;
  storage: FakeStorage;
  /** Tables that answer "does not exist" (0023 not applied). */
  missing: Set<string>;
}

/** 0023's LATE_COPY: the files of a copy that was still copying are queued an hour on. */
export const LATE_COPY_MS = 3_600_000;

function queue(db: FakeDb, paths: string[], late = false) {
  const due = late ? new Date(Date.now() + LATE_COPY_MS).toISOString() : new Date(0).toISOString();
  for (const path of paths) {
    const row = db
      .rows("storage_cleanup_queue")
      .find((r) => r.bucket_id === "brand-ads" && r.path === path);
    if (row) {
      if (late && String(row.next_attempt_at) < due) row.next_attempt_at = due;
      continue;
    }
    db.rows("storage_cleanup_queue").push({
      id: db.nextId(),
      bucket_id: "brand-ads",
      path,
      attempts: 0,
      next_attempt_at: due,
      queued_at: new Date().toISOString(),
    });
  }
}

const pathsOf = (files: unknown) =>
  (Array.isArray(files) ? (files as Row[]) : []).map((f) => String(f.path));

/** 0023's functions, with the answers verify-0023 checks. */
function installCopyFunctions(db: FakeDb) {
  const copies = () => db.rows("brand_ad_copies");
  const find = (id: unknown) => copies().find((c) => c.asset_id === id);
  db.rpcs["start_brand_ad_copy"] = (a) => {
    const c = find(a.p_asset);
    if (c) {
      if (c.deliverable_id !== a.p_deliverable || c.sokosauti_brand_user_id !== a.p_brand)
        return { data: { status: "conflict" }, error: null };
      if (c.status === "ready")
        return { data: { status: "ready", files: c.files, media_kind: c.media_kind }, error: null };
      if (c.status === "purged")
        return { data: { status: "purged", reason: c.purged_reason }, error: null };
      const next = new Set(pathsOf(a.p_files));
      queue(
        db,
        pathsOf(c.files).filter((p) => !next.has(p)),
        true,
      );
      Object.assign(c, {
        status: "copying",
        files: a.p_files,
        media_kind: a.p_media_kind,
        copy_attempts: Number(c.copy_attempts) + 1,
        updated_at: new Date().toISOString(),
      });
      return {
        data: { status: "copying", files: a.p_files, media_kind: a.p_media_kind },
        error: null,
      };
    }
    if (copies().some((r) => r.deliverable_id === a.p_deliverable && r.status !== "purged"))
      return { data: { status: "conflict" }, error: null };
    copies().push({
      asset_id: a.p_asset,
      sokosauti_brand_user_id: a.p_brand,
      creator_id: a.p_creator,
      creator_deleted_at: null,
      booking_id: a.p_booking,
      deliverable_id: a.p_deliverable,
      source_post_id: a.p_post,
      media_kind: a.p_media_kind,
      files: a.p_files,
      source_paths: a.p_sources,
      status: "copying",
      copy_attempts: 1,
      hold_until: null,
      purged_reason: null,
      purged_at: null,
      notice_reason: null,
      notice_report_id: null,
      notice_sent_at: null,
      notice_attempts: 0,
      known_checked_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    return {
      data: { status: "copying", files: a.p_files, media_kind: a.p_media_kind },
      error: null,
    };
  };
  db.rpcs["finish_brand_ad_copy"] = (a) => {
    const c = find(a.p_asset);
    if (!c) return { data: "absent", error: null };
    if (c.status === "copying" && JSON.stringify(c.files) === JSON.stringify(a.p_files)) {
      c.status = "ready";
      return { data: "ready", error: null };
    }
    if (c.status === "purged") queue(db, pathsOf(a.p_files));
    return { data: c.status, error: null };
  };
  db.rpcs["fail_brand_ad_copy"] = (a) => {
    const c = find(a.p_asset);
    if (!c) return { data: "absent", error: null };
    if (c.status !== "copying") return { data: c.status, error: null };
    queue(db, pathsOf(c.files), true);
    Object.assign(c, { status: "failed", files: [], last_error: a.p_error });
    return { data: "failed", error: null };
  };
  db.rpcs["purge_brand_ad_copy"] = (a) => {
    const c = find(a.p_asset);
    if (!c || c.status === "purged") return { data: [], error: null };
    if (c.hold_until && Date.parse(String(c.hold_until)) > Date.now() && a.p_moderator !== true)
      return { data: null, error: { code: "55006", message: "held_for_report" } };
    const paths = pathsOf(c.files);
    queue(db, paths, c.status === "copying");
    Object.assign(c, {
      status: "purged",
      files: [],
      purged_reason: a.p_reason,
      purged_at: new Date().toISOString(),
      notice_reason: a.p_notice ?? c.notice_reason,
      notice_report_id: a.p_notice ? (a.p_report ?? null) : c.notice_report_id,
      hold_until: null,
    });
    return { data: paths, error: null };
  };
  db.rpcs["brand_ad_paths_in_use"] = (a) => ({
    data: (a.p_names as string[]).filter((n) =>
      copies().some((c) => c.status !== "purged" && pathsOf(c.files).includes(n)),
    ),
    error: null,
  });
}

function fakeStorage(): FakeStorage {
  return {
    objects: {
      "creator-media": new Set(),
      "brand-ads": new Set(),
      "safety-evidence": new Set(),
    },
    copies: [],
    removed: [],
    hang: new Set(),
    fail: new Set(),
  };
}

function storageApi(s: FakeStorage) {
  return {
    from: (bucket: string) => ({
      copy: async (from: string, to: string, o?: { destinationBucket?: string }) => {
        if (s.hang.has(from)) return new Promise<never>(() => {});
        const dest = o?.destinationBucket ?? bucket;
        s.copies.push({ from: `${bucket}/${from}`, to: `${dest}/${to}`, bucket: dest });
        if (s.fail.has(from)) return { data: null, error: { message: "storage busy" } };
        if (!s.objects[bucket]?.has(from))
          return { data: null, error: { message: "Object not found" } };
        if (s.objects[dest]!.has(to))
          return { data: null, error: { message: "The resource already exists" } };
        s.objects[dest]!.add(to);
        return { data: { path: to }, error: null };
      },
      remove: async (paths: string[]) => {
        s.removed.push({ bucket, paths });
        for (const p of paths) s.objects[bucket]?.delete(p);
        return { data: [], error: null };
      },
      list: async (dir: string, o?: { search?: string }) => ({
        data: [...(s.objects[bucket] ?? [])]
          .filter((p) => p.startsWith(`${dir}/`) && (!o?.search || p.endsWith(`/${o.search}`)))
          .map((p) => ({ name: p.slice(dir.length + 1) })),
        error: null,
      }),
      createSignedUrls: async (paths: string[], expires: number) => ({
        data: paths.map((p) => ({
          path: p,
          signedUrl: `https://project.supabase.co/storage/v1/object/sign/${bucket}/${p}?expires=${expires}`,
          error: null,
        })),
        error: null,
      }),
    }),
  };
}

/** A database with A's booked, approved reel P7 (cover and video) and its files in creator-media. */
export function fakeAds(): FakeAds {
  const db = new FakeDb();
  db.seed(
    "profiles",
    { id: CREATOR, handle: "amina_creates" },
    { id: OTHER_CREATOR, handle: "baraka" },
  );
  db.seed("post_bookings", {
    post_id: POST,
    creator_id: CREATOR,
    booking_id: BOOKING,
    deliverable_id: DELIVERABLE,
    brand_user_id: BRAND,
    content_type: "reel",
    files_by_role: {
      cover: `${CREATOR}/7-cover.jpg`,
      media: `${CREATOR}/7-norm.mp4`,
      trailer: `${CREATOR}/7-norm.mp4`,
      slides: [],
    },
    removed_reason: null,
    review_status: "approved",
  });
  installCopyFunctions(db);
  const storage = fakeStorage();
  storage.objects["creator-media"]!.add(`${CREATOR}/7-cover.jpg`).add(`${CREATOR}/7-norm.mp4`);
  const missing = new Set<string>();
  const base = db.client() as unknown as { from: (t: string) => unknown; rpc: unknown };
  const admin = {
    ...base,
    from: (table: string) => {
      if (missing.has(table)) {
        const err = {
          data: null,
          error: { code: "PGRST205", message: `Could not find the table 'public.${table}'` },
        };
        const chain: Record<string, unknown> = {};
        for (const m of [
          "select",
          "insert",
          "update",
          "delete",
          "eq",
          "neq",
          "in",
          "is",
          "lt",
          "lte",
          "or",
          "not",
          "order",
          "limit",
          "maybeSingle",
        ]) {
          chain[m] = () => chain;
        }
        chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(err).then(ok);
        return chain;
      }
      return base.from(table);
    },
    rpc: async (name: string, args: Row = {}) => {
      if (missing.has(name))
        return {
          data: null,
          error: { code: "PGRST202", message: `Could not find the function public.${name}` },
        };
      return (base.rpc as (n: string, a: Row) => Promise<unknown>)(name, args);
    },
    storage: storageApi(storage),
  } as unknown as SupabaseClient;
  return { db, admin, storage, missing };
}

/**
 * Signs a message the way SokoSauti does (src/lib/server/shared/creatorsSync.ts in the SokoSauti
 * repo): adsEnvelope puts the fields first and then v, route, dir, a fresh request_id and the action;
 * callCreators sends JSON.stringify of it, with X-Sync-Timestamp = Date.now() in ms and
 * X-Sync-Signature = "sha256=" + hex HMAC-SHA256(CREATORS_SYNC_SECRET, `${timestamp}.${body}`).
 */
export function sokosautiEnvelope(
  action: string,
  fields: Record<string, unknown> = {},
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...fields,
    v: 1,
    route: "/api/public/sokosauti/ads",
    dir: "sokosauti>creators",
    request_id: crypto.randomUUID(),
    action,
    ...over,
  };
}

export function signedRequest(
  body: Record<string, unknown> | string,
  opts: { secret?: string; timestamp?: number; signature?: string | null } = {},
): Request {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const ts = String(opts.timestamp ?? Date.now());
  const sig = createHmac("sha256", opts.secret ?? SECRET)
    .update(`${ts}.${raw}`)
    .digest("hex");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Sync-Timestamp": ts,
  };
  if (opts.signature !== null) headers["X-Sync-Signature"] = opts.signature ?? `sha256=${sig}`;
  return new Request("https://creators.sokosauti.com/api/public/sokosauti/ads", {
    method: "POST",
    headers,
    body: raw,
  });
}

/** asset.save's body for P7, as SokoSauti's assetSaveBody builds it. */
export function saveBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    asset_id: ASSET,
    deliverable_id: DELIVERABLE,
    booking_id: BOOKING,
    source_post_id: POST,
    creator_external_id: CREATOR,
    brand_user_id: BRAND,
    kind: "reel",
    ...over,
  };
}
