// In-app reports (src/lib/reports.server.ts): what a report keeps (private evidence copies, the
// reported account's identity), who may report what, the hourly limit, repeat reports, and each
// moderator action. Runs against an in-memory stand-in for the service-role client: tables,
// storage buckets, the 0018 and 0019 RPCs and Auth admin calls.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ACCOUNT_EVIDENCE_LIMIT,
  EVIDENCE_BUCKET,
  EVIDENCE_URL_SECONDS,
  KEPT_NOTES,
  MAX_EXTERNAL_EVIDENCE_BYTES,
  PUBLIC_BUCKET,
  REPEATS_PER_HOUR,
  REPORTS_PER_HOUR,
  REPORT_BUSY_FOR_REPORTER,
  ReportError,
  SUSPENSION_BAN,
  actOnReport,
  copyEvidence,
  evidenceDest,
  evidenceLinks,
  externalEvidenceAllowed,
  isModerator,
  resolveReportTarget,
  storagePath,
  storeReportEvidence,
  refuseIfSuspended,
  submitReport,
  suspendedIds,
  suspendedIdsStrict,
  type SuspensionDeps,
} from "../../src/lib/reports.server";

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

const REPORTER = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const MOD = "44444444-4444-4444-8444-444444444444";
const POST = "55555555-5555-4555-8555-555555555555";
const CONV = "66666666-6666-4666-8666-666666666666";
const MSG = "77777777-7777-4777-8777-777777777777";
const STORY = "88888888-8888-4888-8888-888888888888";
const COMMENT = "99999999-9999-4999-8999-999999999999";
const PUBLIC = "https://x.supabase.co/storage/v1/object/public/creator-media/";

/** Parses the PostgREST or() string fileInUse sends: col.eq."v" and slides.cs.{"v"}. */
function orFilter(expr: string): Filter {
  const parts = expr.split(/,(?=[a-z_]+\.(?:eq|cs)\.)/);
  const tests = parts.map((p) => {
    const m = /^([a-z_]+)\.(eq|cs)\.(.*)$/.exec(p)!;
    const raw = m[3]!.replace(/^\{?"/, "").replace(/"\}?$/, "");
    return (r: Row) =>
      m[2] === "eq" ? r[m[1]!] === raw : ((r[m[1]!] as string[] | null) ?? []).includes(raw);
  });
  return (r) => tests.some((t) => t(r));
}

function fakeAdmin(seed: Record<string, Row[]>, files: Record<string, string[]> = {}) {
  const db: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) db[k] = v.map((r) => ({ ...r }));
  const storage: Record<string, Set<string>> = {
    [PUBLIC_BUCKET]: new Set(files[PUBLIC_BUCKET] ?? []),
    [EVIDENCE_BUCKET]: new Set(files[EVIDENCE_BUCKET] ?? []),
    "brand-ads": new Set(files["brand-ads"] ?? []),
  };
  const bans: Array<{ id: string; ban: string }> = [];
  const rpcs: Array<{ fn: string; args: Row }> = [];
  // The column list of every select, by table.
  const selects: Array<{ table: string; cols: string }> = [];
  const flags = {
    removeFails: false,
    rateLimitInDb: false,
    copyFails: new Set<string>(),
    // Another action took the report's lease: every renewal fails.
    leaseLost: false,
    // Runs on the renewal that finds the lease taken (what the other action did meanwhile).
    onLeaseLost: null as null | ((report: Row) => void),
    // Runs when an action is recorded, before the row changes.
    onRecord: null as null | ((report: Row) => void),
    listFails: false,
  };
  let seq = 0;

  function builder(table: string) {
    const rows = () => (db[table] ??= []);
    const filters: Filter[] = [];
    let op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
    let payload: Row | Row[] | null = null;
    let onConflict: string | null = null;
    let ignoreDuplicates = false;
    let countMode = false;
    let head = false;
    let order: { col: string; asc: boolean } | null = null;
    let limit: number | null = null;
    let returning = false;

    const run = (): { data: unknown; error: unknown; count?: number } => {
      if (op === "insert") {
        const row: Row = {
          id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
          status: "open",
          created_at: new Date().toISOString(),
          evidence_copies: [],
          history: [],
          ...(payload as Row),
        };
        if (table === "content_reports") {
          if (flags.rateLimitInDb) {
            return { data: null, error: { code: "P0001", message: "report_rate_limited" } };
          }
          const clash = rows().some(
            (r) =>
              r.status === "open" &&
              r.target_id !== null &&
              r.reporter_id === row.reporter_id &&
              r.target_type === row.target_type &&
              r.target_id === row.target_id &&
              r.reason === row.reason,
          );
          if (clash) return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        rows().push(row);
        return { data: returning ? row : null, error: null };
      }
      if (op === "upsert") {
        const list = Array.isArray(payload) ? payload : [payload!];
        const keys = (onConflict ?? "id").split(",");
        for (const p of list) {
          const i = rows().findIndex((r) => keys.every((k) => r[k] === p[k]));
          if (i >= 0) {
            if (!ignoreDuplicates) rows()[i] = { ...rows()[i], ...p };
          } else rows().push({ ...p });
        }
        return { data: null, error: null };
      }
      const hit = rows().filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        hit.forEach((r) => Object.assign(r, payload));
        return { data: returning ? hit.map((r) => ({ ...r })) : null, error: null };
      }
      if (op === "delete") {
        db[table] = rows().filter((r) => !hit.includes(r));
        return { data: null, error: null };
      }
      let out = [...hit];
      if (order) {
        const { col, asc } = order;
        out.sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (asc ? 1 : -1));
      }
      if (limit !== null) out = out.slice(0, limit);
      return { data: head ? null : out, error: null, count: countMode ? hit.length : undefined };
    };

    const b = {
      select(cols?: string, o?: { count?: string; head?: boolean }) {
        if (cols) selects.push({ table, cols });
        if (op === "insert" || op === "update") returning = true;
        countMode = !!o?.count;
        head = !!o?.head;
        return b;
      },
      insert(row: Row) {
        op = "insert";
        payload = row;
        return b;
      },
      update(row: Row) {
        op = "update";
        payload = row;
        return b;
      },
      upsert(row: Row | Row[], o?: { onConflict?: string; ignoreDuplicates?: boolean }) {
        op = "upsert";
        payload = row;
        onConflict = o?.onConflict ?? null;
        ignoreDuplicates = !!o?.ignoreDuplicates;
        return b;
      },
      delete() {
        op = "delete";
        return b;
      },
      eq(col: string, v: unknown) {
        filters.push((r) => r[col] === v);
        return b;
      },
      neq(col: string, v: unknown) {
        filters.push((r) => r[col] !== v);
        return b;
      },
      gte(col: string, v: string) {
        filters.push((r) => String(r[col]) >= v);
        return b;
      },
      in(col: string, vs: unknown[]) {
        filters.push((r) => vs.includes(r[col]));
        return b;
      },
      is(col: string, v: null) {
        filters.push((r) => (r[col] ?? null) === v);
        return b;
      },
      or(expr: string) {
        filters.push(orFilter(expr));
        return b;
      },
      order(col: string, o?: { ascending?: boolean }) {
        order = { col, asc: o?.ascending !== false };
        return b;
      },
      limit(n: number) {
        limit = n;
        return b;
      },
      maybeSingle() {
        const r = run();
        const list = (r.data as Row[] | null) ?? [];
        return Promise.resolve({ data: list[0] ?? null, error: r.error });
      },
      single() {
        const r = run();
        if (r.error) return Promise.resolve({ data: null, error: r.error });
        return Promise.resolve({ data: r.data, error: null });
      },
      then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    return b;
  }

  const bucket = (name: string) => ({
    copy: async (from: string, to: string, o?: { destinationBucket?: string }) => {
      if (flags.copyFails.has(from)) return { data: null, error: { message: "storage busy" } };
      if (!storage[name]!.has(from)) return { data: null, error: { message: "Object not found" } };
      storage[o?.destinationBucket ?? name]!.add(to);
      return { data: { path: to }, error: null };
    },
    list: async (folder: string, o?: { limit?: number; offset?: number }) => {
      const names = [...storage[name]!]
        .filter((p) => p.startsWith(`${folder}/`))
        .map((p) => p.slice(folder.length + 1))
        .sort();
      const from = o?.offset ?? 0;
      return {
        data: names.slice(from, from + (o?.limit ?? 100)).map((n) => ({ name: n })),
        error: null,
      };
    },
    remove: async (paths: string[]) => {
      if (flags.removeFails) return { data: null, error: { message: "storage down" } };
      paths.forEach((p) => storage[name]!.delete(p));
      return { data: [], error: null };
    },
    upload: async (path: string) => {
      storage[name]!.add(path);
      return { data: { path }, error: null };
    },
    createSignedUrls: async (paths: string[], expires: number) => ({
      data: paths.map((p) => ({ path: p, signedUrl: `https://signed/${name}/${p}?e=${expires}` })),
      error: null,
    }),
  });

  // The lease of 0019: claim refuses while another holder's lease runs; release and renewal only
  // by its token.
  const leaseRunning = (r: Row) =>
    !!r.working_until && Date.parse(r.working_until as string) > Date.now();
  const runRpc = async (fn: string, args: Row) => {
    rpcs.push({ fn, args });
    if (fn === "extend_report_action") {
      const r = (db.content_reports ?? []).find((x) => x.id === args._report_id);
      if (!r || r.working_token !== args._token || flags.leaseLost) {
        if (r && flags.onLeaseLost) flags.onLeaseLost(r);
        return { data: null, error: { message: "lease_lost" } };
      }
      r.working_until = new Date(Date.now() + (args._seconds as number) * 1000).toISOString();
      return { data: null, error: null };
    }
    if (fn === "append_report_evidence") {
      const r = (db.content_reports ?? []).find((x) => x.id === args._report_id);
      if (!r || r.status === "dismissed") return { data: "dismissed", error: null };
      if (leaseRunning(r)) return { data: "busy", error: null };
      r.evidence_copies = Array.from(
        new Set([...((r.evidence_copies as string[]) ?? []), ...(args._copies as string[])]),
      );
      const notCopied = args._not_copied as string[];
      if (notCopied.length) {
        const snap = (r.snapshot as Row | null) ?? {};
        const before = Array.isArray(snap.evidence_not_copied)
          ? (snap.evidence_not_copied as string[])
          : [];
        r.snapshot = {
          ...snap,
          evidence_not_copied: Array.from(new Set([...before, ...notCopied])),
        };
      }
      return { data: "ok", error: null };
    }
    if (fn === "claim_report_action") {
      const r = (db.content_reports ?? []).find((x) => x.id === args._report_id);
      if (!r) return { data: null, error: { message: "report_not_found" } };
      if (leaseRunning(r)) return { data: null, error: { message: "report_busy" } };
      r.working_until = new Date(Date.now() + (args._seconds as number) * 1000).toISOString();
      r.working_token = args._token;
      return { data: r.status, error: null };
    }
    if (fn === "release_report_action") {
      const r = (db.content_reports ?? []).find((x) => x.id === args._report_id);
      if (r && r.working_token === args._token) {
        r.working_until = null;
        r.working_token = null;
      }
      return { data: null, error: null };
    }
    if (fn === "record_report_action") {
      const r = (db.content_reports ?? []).find((x) => x.id === args._report_id);
      if (r && flags.onRecord) flags.onRecord(r);
      if (!r) return { data: null, error: { message: "report_not_found" } };
      if (r.status === "dismissed") return { data: null, error: { message: "report_dismissed" } };
      if (args._action === "dismissed" && r.status !== "open") {
        return { data: null, error: { message: "report_not_open" } };
      }
      const status =
        args._action === "dismissed"
          ? "dismissed"
          : args._action === "escalated"
            ? r.status
            : "actioned";
      Object.assign(r, {
        status,
        action_taken: args._action,
        reviewed_by: args._moderator,
        reason: args._action === "escalated" ? "child_safety" : r.reason,
        authority_reference:
          args._action === "reported_to_authorities" ? args._reference : r.authority_reference,
        history: [
          ...((r.history as Row[]) ?? []),
          {
            action: args._action,
            note: args._note,
            detail: args._detail,
            reference: args._reference,
          },
        ],
      });
      return { data: { status, action_taken: args._action }, error: null };
    }
    if (fn === "revoke_user_sessions") return { data: 1, error: null };
    // purge_brand_ad_copy (migration 0023): a report hold refuses every purge but a moderator's.
    if (fn === "purge_brand_ad_copy") {
      const c = (db.brand_ad_copies ?? []).find((x) => x.asset_id === args.p_asset);
      if (!c || c.status === "purged") return { data: [], error: null };
      if (c.hold_until && Date.parse(String(c.hold_until)) > Date.now() && !args.p_moderator) {
        return { data: null, error: { code: "55006", message: "held_for_report" } };
      }
      const paths = ((c.files as Row[]) ?? []).map((x) => x.path as string);
      Object.assign(c, {
        status: "purged",
        files: [],
        purged_reason: args.p_reason,
        notice_reason: args.p_notice,
        notice_report_id: args.p_report,
        hold_until: null,
      });
      return { data: paths, error: null };
    }
    if (fn === "account_storage_paths") {
      if (flags.listFails) return { data: null, error: { message: "statement timeout" } };
      const uid = args._user_id as string;
      const trailers = new Set(
        (db.posts ?? []).filter((p) => p.creator_id === uid).map((p) => p.trailer_url as string),
      );
      const list = [...storage[PUBLIC_BUCKET]!]
        .filter(
          (p) => p.startsWith(`${uid}/`) || p.startsWith(`avatars/${uid}/`) || trailers.has(p),
        )
        .sort();
      return { data: list, error: null };
    }
    return { data: null, error: { message: `unknown rpc ${fn}` } };
  };
  // PostgREST pages a set-returning function with .range().
  const rpc = (fn: string, args: Row) => {
    const p = runRpc(fn, args);
    return Object.assign(p, {
      range: (from: number, to: number) =>
        p.then((r) =>
          Array.isArray(r.data) ? { ...r, data: (r.data as unknown[]).slice(from, to + 1) } : r,
        ),
    });
  };

  const client = {
    from: (t: string) => builder(t),
    rpc,
    storage: { from: (name: string) => bucket(name) },
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: { ban_duration: string }) => {
          bans.push({ id, ban: attrs.ban_duration });
          return { data: {}, error: null };
        },
        getUserById: async (id: string) => ({
          data: { user: { id, email: `${id.slice(0, 4)}@example.com`, created_at: "2026-01-01" } },
          error: null,
        }),
      },
    },
  };
  return { admin: client as unknown as SupabaseClient, db, storage, bans, rpcs, flags, selects };
}

const POST_FILES = [`${OWNER}/1-cover.jpg`, `${OWNER}/1-norm.mp4`, `${OWNER}/1-a.jpg`];

const seed = () => ({
  posts: [
    {
      id: POST,
      creator_id: OWNER,
      type: "Photo",
      title: "Sunset",
      caption: "hello",
      cover_url: POST_FILES[0],
      media_url: null,
      trailer_url: POST_FILES[1],
      slides: [POST_FILES[2], POST_FILES[0]],
      created_at: "2026-10-01T00:00:00Z",
    },
    {
      id: "p2",
      creator_id: OWNER,
      type: "Photo",
      title: "Second",
      cover_url: `${OWNER}/2-cover.jpg`,
      media_url: null,
      trailer_url: null,
      slides: [],
    },
  ],
  comments: [
    { id: COMMENT, post_id: POST, user_id: OWNER, body: "rude", parent_id: null, created_at: "x" },
  ],
  profiles: [
    {
      id: OWNER,
      handle: "owner",
      display_name: "Owner",
      bio: "bio",
      avatar_url: `${PUBLIC}avatars/${OWNER}/a.png`,
      cover_url: null,
      created_at: "2026-02-02",
      disabled: false,
    },
    { id: REPORTER, handle: "reporter", display_name: "Reporter" },
    { id: OTHER, handle: "other", display_name: "Other" },
  ],
  stories: [
    {
      id: STORY,
      user_id: OWNER,
      media_url: `${PUBLIC}${OWNER}/stories/1.jpg`,
      media_type: "image",
      caption: null,
    },
  ],
  conversations: [{ id: CONV, is_group: false, title: null, created_by: OWNER, created_at: "x" }],
  conversation_participants: [
    { conversation_id: CONV, user_id: OWNER },
    { conversation_id: CONV, user_id: REPORTER },
  ],
  messages: [
    {
      id: MSG,
      conversation_id: CONV,
      sender_id: OWNER,
      body: "send me a photo",
      created_at: "2026-10-02T00:00:00Z",
    },
    {
      id: "m2",
      conversation_id: CONV,
      sender_id: REPORTER,
      body: "no",
      created_at: "2026-10-03T00:00:00Z",
    },
  ],
  content_reports: [] as Row[],
  user_roles: [{ user_id: MOD, role: "moderator" }],
  account_suspensions: [] as Row[],
  storage_cleanup_queue: [] as Row[],
});

const publicFiles = () => ({
  [PUBLIC_BUCKET]: [
    ...POST_FILES,
    `${OWNER}/2-cover.jpg`,
    `avatars/${OWNER}/a.png`,
    `${OWNER}/stories/1.jpg`,
  ],
});

function deps() {
  const calls: string[] = [];
  const d: SuspensionDeps = {
    hideInDirectory: async (id, reason) => (calls.push(`directory:${id}:${reason}`), true),
    stopBilling: async (id) => (calls.push(`billing:${id}`), { ok: true, subscriptions: 1 }),
  };
  return { d, calls };
}

describe("storagePath and external evidence", () => {
  it("keeps bare paths and reads public and signed creator-media URLs", () => {
    expect(storagePath("a/b.jpg")).toBe("a/b.jpg");
    expect(storagePath(`${PUBLIC}u/stories/1.jpg`)).toBe("u/stories/1.jpg");
    expect(
      storagePath("https://x.supabase.co/storage/v1/object/sign/creator-media/u/a%20b.mp4?token=t"),
    ).toBe("u/a b.mp4");
  });
  it("drops empty values and URLs outside the bucket", () => {
    expect(storagePath("")).toBeNull();
    expect(storagePath(null)).toBeNull();
    expect(storagePath("https://example.com/a.jpg")).toBeNull();
  });
  it("fetches external files only from the app's own hosts, over https", () => {
    expect(externalEvidenceAllowed("https://sokosauti.com/logos/a.png")).toBe(true);
    expect(
      externalEvidenceAllowed("https://abc.supabase.co/storage/v1/object/public/x/a.png"),
    ).toBe(true);
    expect(externalEvidenceAllowed("https://lh3.googleusercontent.com/a.png")).toBe(true);
    for (const u of [
      "http://sokosauti.com/a.png",
      "https://evil.example/a.png",
      "https://sokosauti.com.evil.example/a.png",
      "https://user:pw@sokosauti.com/a.png",
      "https://sokosauti.com:8443/a.png",
      "not a url",
    ]) {
      expect(externalEvidenceAllowed(u), u).toBe(false);
    }
  });
  it("names one private copy per report and source", () => {
    expect(evidenceDest("r1", "u/a.jpg")).toBe(evidenceDest("r1", "u/a.jpg"));
    expect(evidenceDest("r1", "u/a.jpg")).not.toBe(evidenceDest("r1", "v/a.jpg"));
    expect(evidenceDest("r1", "u/a.jpg")).toMatch(/^reports\/r1\/[0-9a-f]{8}-a\.jpg$/);
  });
});

describe("external evidence downloads", () => {
  afterEach(() => vi.unstubAllGlobals());
  const png = () =>
    new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } });
  const moved = (to: string) => new Response(null, { status: 302, headers: { location: to } });

  it("follow redirects by hand, each to an allowed host (the Workers runtime has no redirect: error)", async () => {
    const calls: Array<{ url: string; redirect?: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, redirect: init.redirect });
      return url.includes("lh3") ? moved("https://lh4.googleusercontent.com/b") : png();
    });
    const { admin, storage } = fakeAdmin(seed());
    const r = await copyEvidence(admin, "r", [], {
      paths: [],
      urls: ["https://lh3.googleusercontent.com/a"],
    });
    expect(r.failed).toEqual([]);
    expect(calls.map((c) => c.redirect)).toEqual(["manual", "manual"]);
    expect(storage[EVIDENCE_BUCKET]!.size).toBe(1);
  });

  it("refuse a redirect to a host of the reported user's choosing, for good (never owed)", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return moved("https://evil.example/x.png");
    });
    const { admin } = fakeAdmin(seed());
    const r = await copyEvidence(admin, "r", [], {
      paths: [],
      urls: ["https://lh3.googleusercontent.com/a"],
    });
    expect(r.refused).toEqual(["https://lh3.googleusercontent.com/a"]);
    expect(r.failed).toEqual([]);
    expect(calls).toEqual(["https://lh3.googleusercontent.com/a"]);
  });

  it("count a file over the size cap and a redirect loop as refused, for good", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/big")
        ? new Response(new Uint8Array(4), {
            headers: { "content-length": String(MAX_EXTERNAL_EVIDENCE_BYTES + 1) },
          })
        : new Response(null, { status: 302, headers: { location: url } }),
    );
    const { admin } = fakeAdmin(seed());
    const r = await copyEvidence(admin, "r", [], {
      paths: [],
      urls: ["https://lh3.googleusercontent.com/big", "https://lh3.googleusercontent.com/loop"],
    });
    expect(r.refused.sort()).toEqual([
      "https://lh3.googleusercontent.com/big",
      "https://lh3.googleusercontent.com/loop",
    ]);
    expect(r.failed).toEqual([]);
  });

  it("count a 404 as refused (never owed), and a 5xx as failed (worth a repeat)", async () => {
    vi.stubGlobal(
      "fetch",
      async (url: string) => new Response(null, { status: url.endsWith("/gone") ? 404 : 503 }),
    );
    const { admin } = fakeAdmin(seed());
    const r = await copyEvidence(admin, "r", [], {
      paths: [],
      urls: ["https://lh3.googleusercontent.com/gone", "https://lh3.googleusercontent.com/busy"],
    });
    expect(r.refused).toEqual(["https://lh3.googleusercontent.com/gone"]);
    expect(r.failed).toEqual(["https://lh3.googleusercontent.com/busy"]);
  });
});

describe("the post snapshot select", () => {
  const POST_COLUMNS = [
    "id",
    "creator_id",
    "type",
    "title",
    "caption",
    "cover_url",
    "media_url",
    "trailer_url",
    "slides",
    "created_at",
  ];
  const postColumns = (selects: Array<{ table: string; cols: string }>) =>
    selects.find((s) => s.table === "posts")!.cols.split(",");

  afterEach(() => {
    vi.doUnmock("@/components/create/flags");
    vi.resetModules();
  });

  it("leaves location out until migration 0020 is applied (LOCATION_ENABLED off)", async () => {
    const f = fakeAdmin(seed());
    await resolveReportTarget(f.admin, REPORTER, "post", POST);
    expect(postColumns(f.selects)).toEqual(POST_COLUMNS);
  });

  it("includes location once LOCATION_ENABLED is on", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      LOCATION_ENABLED: true,
    }));
    const { resolveReportTarget: resolve } = await import("../../src/lib/reports.server");
    const f = fakeAdmin(seed());
    f.db.posts![0]!.location = "Nairobi";
    const t = await resolve(f.admin, REPORTER, "post", POST);
    expect(postColumns(f.selects)).toEqual([
      ...POST_COLUMNS.slice(0, 5),
      "location",
      ...POST_COLUMNS.slice(5),
    ]);
    expect(t.snapshot).toMatchObject({ id: POST, location: "Nairobi" });
  });
});

describe("resolveReportTarget", () => {
  it("keeps a copy of a post, every storage path it uses once, and who posted it", async () => {
    const { admin } = fakeAdmin(seed());
    const t = await resolveReportTarget(admin, REPORTER, "post", POST);
    expect(t.ownerId).toBe(OWNER);
    expect(t.snapshot).toMatchObject({
      id: POST,
      caption: "hello",
      owner: { id: OWNER, handle: "owner", display_name: "Owner", email: "2222@example.com" },
    });
    expect(t.evidencePaths.sort()).toEqual([...POST_FILES].sort());
  });

  it("reads a story's public URL as its storage path, and keeps an external logo URL", async () => {
    const s = seed();
    s.profiles[2]!.avatar_url = "https://sokosauti.com/logos/brand.png";
    const { admin } = fakeAdmin(s);
    expect((await resolveReportTarget(admin, REPORTER, "story", STORY)).evidencePaths).toEqual([
      `${OWNER}/stories/1.jpg`,
    ]);
    expect((await resolveReportTarget(admin, REPORTER, "profile", OTHER)).externalUrls).toEqual([
      "https://sokosauti.com/logos/brand.png",
    ]);
  });

  it("refuses an item that is gone, and the reporter's own item", async () => {
    const { admin } = fakeAdmin(seed());
    await expect(resolveReportTarget(admin, REPORTER, "post", OTHER)).rejects.toThrow(
      "This post is no longer available.",
    );
    await expect(resolveReportTarget(admin, OWNER, "comment", COMMENT)).rejects.toThrow(
      "You can't report your own comment.",
    );
  });

  it("lets only a member of the chat report a message or the chat", async () => {
    const { admin } = fakeAdmin(seed());
    await expect(resolveReportTarget(admin, OTHER, "message", MSG)).rejects.toBeInstanceOf(
      ReportError,
    );
    await expect(resolveReportTarget(admin, OTHER, "conversation", CONV)).rejects.toThrow(
      "You can only report your own chats.",
    );
    expect((await resolveReportTarget(admin, REPORTER, "message", MSG)).ownerId).toBe(OWNER);
  });

  it("files a one-to-one chat against the other person and leaves the reporter's name out", async () => {
    const { admin } = fakeAdmin(seed());
    const t = await resolveReportTarget(admin, REPORTER, "conversation", CONV);
    expect(t.ownerId).toBe(OWNER);
    const snap = t.snapshot as { participants: string[]; people: Row[]; messages: Row[] };
    expect(snap.participants).toEqual([OWNER]);
    expect(snap.people.map((p) => p.handle)).toEqual(["owner"]);
    expect(snap.messages.map((m) => [m.id, m.sender_id])).toEqual([
      ["m2", "reporter"],
      [MSG, OWNER],
    ]);
    expect(JSON.stringify(t.snapshot)).not.toContain(REPORTER);
  });

  it("keeps every member's identity for a group chat", async () => {
    const s = seed();
    s.conversations[0]!.is_group = true;
    s.conversation_participants.push({ conversation_id: CONV, user_id: OTHER });
    const { admin } = fakeAdmin(s);
    const t = await resolveReportTarget(admin, REPORTER, "conversation", CONV);
    expect(t.ownerId).toBeNull();
    const ids = ((t.snapshot.identities as Row[]) ?? []).map((i) => i.id).sort();
    expect(ids).toEqual([OWNER, OTHER].sort());
  });

  it("needs no item for a general concern", async () => {
    const { admin } = fakeAdmin(seed());
    expect(await resolveReportTarget(admin, REPORTER, "other", null)).toEqual({
      ownerId: null,
      snapshot: {},
      evidencePaths: [],
      externalUrls: [],
    });
  });
});

const input = {
  target_type: "post" as const,
  target_id: POST,
  reason: "child_safety" as const,
  details: "  please look  ",
};

async function file(
  f: ReturnType<typeof fakeAdmin>,
  i: Parameters<typeof submitReport>[2] = input,
) {
  const r = await submitReport(f.admin, REPORTER, i);
  if (!r.duplicate) await storeReportEvidence(f.admin, r.id, r.target);
  return r;
}

describe("submitReport", () => {
  it("stores the report, then its files go into private evidence storage", async () => {
    const f = fakeAdmin(seed(), publicFiles());
    const r = await file(f);
    expect(r.duplicate).toBe(false);
    const row = f.db.content_reports![0]!;
    expect(row).toMatchObject({
      reporter_id: REPORTER,
      target_type: "post",
      target_id: POST,
      target_owner_id: OWNER,
      reason: "child_safety",
      details: "please look",
    });
    const copies = row.evidence_copies as string[];
    expect(copies.sort()).toEqual(POST_FILES.map((p) => evidenceDest(row.id as string, p)).sort());
    for (const c of copies) expect(f.storage[EVIDENCE_BUCKET]!.has(c)).toBe(true);
  });

  it("records the files it could not copy", async () => {
    const f = fakeAdmin(seed(), { [PUBLIC_BUCKET]: [POST_FILES[0]!] });
    await file(f);
    const row = f.db.content_reports![0]!;
    expect(row.evidence_copies).toHaveLength(1);
    expect((row.snapshot as Row).evidence_not_copied).toEqual([POST_FILES[1], POST_FILES[2]]);
  });

  it("adds a repeat report to the open one: the first copy stays, the new state and note are added", async () => {
    const f = fakeAdmin(seed(), publicFiles());
    await file(f);
    f.db.posts![0]!.caption = "edited";
    const again = await file(f, { ...input, details: "more messages" });
    expect(again).toMatchObject({ duplicate: true, noteAdded: true });
    expect(f.db.content_reports).toHaveLength(1);
    const row = f.db.content_reports![0]!;
    const snap = row.snapshot as Row;
    expect(snap.caption).toBe("hello");
    expect((snap.updates as Row[]).map((u) => (u.state as Row).caption)).toEqual(["edited"]);
    expect((snap.notes as Row[]).map((n) => n.text)).toEqual(["more messages"]);
    expect(row.details).toBe("please look");
    const same = await file(f, { ...input, details: "more messages" });
    expect(same).toMatchObject({ duplicate: true, noteAdded: false });
  });

  it("merges a reported chat's messages across repeat reports", async () => {
    const f = fakeAdmin(seed());
    const chat = {
      target_type: "conversation" as const,
      target_id: CONV,
      reason: "child_safety" as const,
      details: null,
    };
    await file(f, chat);
    f.db.messages!.push({
      id: "m3",
      conversation_id: CONV,
      sender_id: OWNER,
      body: "new",
      created_at: "2026-10-04T00:00:00Z",
    });
    await file(f, chat);
    const msgs = (f.db.content_reports![0]!.snapshot as Row).messages as Row[];
    expect(msgs.map((m) => m.id)).toEqual(["m3", "m2", MSG]);
  });

  it(`refuses an account's report number ${REPORTS_PER_HOUR + 1} within an hour`, async () => {
    const now = new Date("2026-10-29T12:00:00Z");
    const recent = Array.from({ length: REPORTS_PER_HOUR }, (_, i) => ({
      id: `r${i}`,
      reporter_id: REPORTER,
      status: "dismissed",
      created_at: new Date(now.getTime() - (i + 1) * 60_000).toISOString(),
    }));
    const { admin } = fakeAdmin({ ...seed(), content_reports: recent });
    await expect(submitReport(admin, REPORTER, input, now)).rejects.toThrow(/a lot of reports/);
  });

  it("still adds a note to an open report past the hourly limit", async () => {
    const now = new Date("2026-10-29T12:00:00Z");
    const recent = Array.from({ length: REPORTS_PER_HOUR }, (_, i) => ({
      id: `r${i}`,
      reporter_id: REPORTER,
      target_type: "post",
      target_id: i === 0 ? POST : `x${i}`,
      reason: "child_safety",
      status: "open",
      snapshot: {},
      created_at: new Date(now.getTime() - (i + 1) * 60_000).toISOString(),
    }));
    const { admin } = fakeAdmin({ ...seed(), content_reports: recent });
    expect(await submitReport(admin, REPORTER, { ...input, details: "urgent" }, now)).toMatchObject(
      {
        id: "r0",
        duplicate: true,
        noteAdded: true,
      },
    );
  });

  it("turns the database's own limit (parallel requests) into the same message", async () => {
    const f = fakeAdmin(seed());
    f.flags.rateLimitInDb = true;
    await expect(submitReport(f.admin, REPORTER, input)).rejects.toThrow(/a lot of reports/);
  });
});

describe("repeat reports (round 3)", () => {
  const at = (i: number) => new Date(Date.UTC(2026, 9, 29, 10, 0, i));

  it("add nothing while a moderator holds the report's lease, and ask the reporter to send a note again", async () => {
    const f = fakeAdmin(seed(), publicFiles());
    await file(f);
    const row = f.db.content_reports![0]!;
    row.working_until = new Date(Date.now() + 60_000).toISOString();
    row.working_token = "moderator";
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      // A note is never dropped quietly: after one more try the reporter is told to send it again.
      const withNote = expect(file(f, { ...input, details: "later" })).rejects.toThrow(
        REPORT_BUSY_FOR_REPORTER,
      );
      await vi.advanceTimersByTimeAsync(2_000);
      await withNote;
      // With nothing new to say, the open report simply stands.
      const plain = file(f, { ...input, details: null });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await plain).toMatchObject({ duplicate: true, noteAdded: false });
    } finally {
      vi.useRealTimers();
    }
    expect((row.snapshot as Row).notes).toBeUndefined();
    expect(row.working_token).toBe("moderator");
    // Claimed twice each (the first try and one more), never taken from the moderator.
    expect(f.rpcs.filter((r) => r.fn === "claim_report_action")).toHaveLength(4);
  });

  it("take a repeat on its second try once a moderator's action ends", async () => {
    const f = fakeAdmin(seed(), publicFiles());
    await file(f);
    const row = f.db.content_reports![0]!;
    row.working_until = new Date(Date.now() + 1_000).toISOString();
    row.working_token = "moderator";
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    try {
      const again = file(f, { ...input, details: "later" });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await again).toMatchObject({ duplicate: true, noteAdded: true });
    } finally {
      vi.useRealTimers();
    }
    expect(((row.snapshot as Row).notes as Row[]).map((n) => n.text)).toEqual(["later"]);
  });

  it(`take ${REPEATS_PER_HOUR} repeats an hour from a reporter, and keep the last ${KEPT_NOTES} notes`, async () => {
    const f = fakeAdmin(seed(), publicFiles());
    await submitReport(f.admin, REPORTER, input, at(0));
    const added: boolean[] = [];
    const dropped: boolean[] = [];
    for (let i = 1; i <= REPEATS_PER_HOUR + 2; i++) {
      const r = await submitReport(f.admin, REPORTER, { ...input, details: `n${i}` }, at(i));
      added.push(r.duplicate && r.noteAdded);
      dropped.push(r.duplicate && !!r.noteDropped);
    }
    expect(added).toEqual([...Array(REPEATS_PER_HOUR).fill(true), ...Array(2).fill(false)]);
    // The reporter is told a note over the limit wasn't added.
    expect(dropped).toEqual([...Array(REPEATS_PER_HOUR).fill(false), ...Array(2).fill(true)]);
    // An hour apart, every repeat is taken, and the notes stop at KEPT_NOTES.
    for (let h = 1; h <= KEPT_NOTES + 5; h++) {
      const when = new Date(at(0).getTime() + h * 3_600_000);
      await submitReport(f.admin, REPORTER, { ...input, details: `h${h}` }, when);
    }
    const notes = (f.db.content_reports![0]!.snapshot as Row).notes as Row[];
    expect(notes).toHaveLength(KEPT_NOTES);
    expect(notes.at(-1)!.text).toBe(`h${KEPT_NOTES + 5}`);
    expect(f.db.content_reports![0]!.working_until).toBeNull();
  });

  it("add a group chat's new members, so the moderator can act on them", async () => {
    const s = seed();
    s.conversations[0]!.is_group = true;
    s.conversation_participants.push({ conversation_id: CONV, user_id: MOD });
    const f = fakeAdmin(s, publicFiles());
    const chat = {
      target_type: "conversation" as const,
      target_id: CONV,
      reason: "sexual" as const,
      details: null,
    };
    await submitReport(f.admin, REPORTER, chat, at(0));
    f.db.conversation_participants!.push({ conversation_id: CONV, user_id: OTHER });
    await submitReport(f.admin, REPORTER, { ...chat, details: "a new member" }, at(1));
    const snap = f.db.content_reports![0]!.snapshot as Row;
    expect((snap.participants as string[]).sort()).toEqual([OWNER, MOD, OTHER].sort());
    expect((snap.identities as Row[]).map((i) => i.id).sort()).toEqual([OWNER, MOD, OTHER].sort());
    await actOnReport(
      f.admin,
      MOD,
      {
        report_id: f.db.content_reports![0]!.id as string,
        action: "suspend",
        note: null,
        authority_reference: null,
        user_id: OTHER,
      },
      new Date(),
      deps().d,
    );
    expect(f.db.account_suspensions!.map((x) => x.user_id)).toEqual([OTHER]);
  });
});

describe("moderation", () => {
  async function reported(
    type: "post" | "comment" | "profile" | "conversation" = "post",
    reason: "child_safety" | "sexual" = "child_safety",
    s = seed(),
  ) {
    const f = fakeAdmin(s, publicFiles());
    const id = { post: POST, comment: COMMENT, profile: OWNER, conversation: CONV }[type];
    const r = await file(f, { target_type: type, target_id: id, reason, details: null });
    return { ...f, reportId: r.id as string };
  }
  const act = (
    admin: SupabaseClient,
    report_id: string,
    action: Parameters<typeof actOnReport>[2]["action"],
    extra: Partial<Parameters<typeof actOnReport>[2]> = {},
    d: SuspensionDeps = deps().d,
  ) =>
    actOnReport(
      admin,
      MOD,
      { report_id, action, note: null, authority_reference: null, ...extra },
      new Date(),
      d,
    );

  it("knows moderators", async () => {
    const { admin } = fakeAdmin(seed());
    expect(await isModerator(admin, MOD)).toBe(true);
    expect(await isModerator(admin, REPORTER)).toBe(false);
  });

  it("remove deletes the post and takes its files out of public storage; copies stay", async () => {
    const { admin, db, storage, reportId } = await reported("post");
    const res = await act(admin, reportId, "remove", { note: " gone " });
    expect(res).toEqual({ status: "actioned", action_taken: "removed" });
    expect(db.posts!.map((p) => p.id)).toEqual(["p2"]);
    for (const f of POST_FILES) expect(storage[PUBLIC_BUCKET]!.has(f)).toBe(false);
    expect(storage[EVIDENCE_BUCKET]!.size).toBe(3);
    expect(db.content_reports![0]!.history).toEqual([
      expect.objectContaining({ action: "removed", note: " gone " }),
    ]);
  });

  it("remove also takes down the files the post uses now (a re-encoded video), after copying them", async () => {
    const f = await reported("post");
    const norm = `${OTHER}/9-norm.mp4`;
    f.storage[PUBLIC_BUCKET]!.add(norm);
    f.db.posts![0]!.trailer_url = norm;
    await act(f.admin, f.reportId, "remove");
    expect(f.storage[PUBLIC_BUCKET]!.has(norm)).toBe(false);
    expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(f.reportId, norm))).toBe(true);
  });

  it("remove leaves a file public when its evidence copy fails, and says so", async () => {
    const f = fakeAdmin(seed(), publicFiles());
    f.flags.copyFails.add(POST_FILES[0]!);
    const r = await file(f);
    await act(f.admin, r.id as string, "remove");
    expect(f.storage[PUBLIC_BUCKET]!.has(POST_FILES[0]!)).toBe(true);
    expect(f.storage[PUBLIC_BUCKET]!.has(POST_FILES[1]!)).toBe(false);
    const detail = String((f.db.content_reports![0]!.history as Row[])[0]!.detail);
    expect(detail).toMatch(/1 files LEFT PUBLIC/);
  });

  it("remove never touches a file in another account's folder that the item points at", async () => {
    const s = seed();
    const victims = `${OTHER}/avatar.jpg`;
    s.profiles[0]!.avatar_url = victims;
    const f = fakeAdmin(s, { [PUBLIC_BUCKET]: [victims] });
    const r = await file(f, {
      target_type: "profile",
      target_id: OWNER,
      reason: "impersonation" as never,
      details: null,
    });
    await act(f.admin, r.id as string, "remove");
    expect(f.storage[PUBLIC_BUCKET]!.has(victims)).toBe(true);
  });

  it("remove keeps a file another post still shows", async () => {
    const s = seed();
    s.posts.push({ id: "p3", creator_id: OTHER, cover_url: POST_FILES[0], slides: [] } as never);
    const f = fakeAdmin(s, publicFiles());
    const r = await file(f);
    await act(f.admin, r.id as string, "remove");
    expect(f.storage[PUBLIC_BUCKET]!.has(POST_FILES[0]!)).toBe(true);
    expect(f.storage[PUBLIC_BUCKET]!.has(POST_FILES[1]!)).toBe(false);
  });

  it("remove queues the files for the cleanup worker when storage refuses", async () => {
    const { admin, db, flags, reportId } = await reported("post");
    flags.removeFails = true;
    await act(admin, reportId, "remove");
    expect(db.storage_cleanup_queue!.map((q) => q.path).sort()).toEqual([...POST_FILES].sort());
  });

  it("remove on a profile clears its photos and bio and takes its listing down", async () => {
    const f = await reported("profile");
    const { d, calls } = deps();
    await act(f.admin, f.reportId, "remove", {}, d);
    expect(f.db.profiles!.find((p) => p.id === OWNER)).toMatchObject({
      avatar_url: null,
      cover_url: null,
      bio: null,
    });
    expect(f.storage[PUBLIC_BUCKET]!.has(`avatars/${OWNER}/a.png`)).toBe(false);
    expect(calls).toEqual([`directory:${OWNER}:cleared`]);
  });

  it("remove on a chat deletes only a message of that chat, once", async () => {
    const { admin, db, reportId } = await reported("conversation");
    await expect(act(admin, reportId, "remove")).rejects.toThrow(/Choose the message/);
    await expect(act(admin, reportId, "remove", { message_id: POST })).rejects.toThrow(
      /not in the reported chat/,
    );
    await act(admin, reportId, "remove", { message_id: MSG });
    expect(db.messages!.map((m) => m.id)).toEqual(["m2"]);
    await expect(act(admin, reportId, "remove", { message_id: MSG })).rejects.toThrow(
      /already removed/,
    );
  });

  it("suspend records the suspension first, keeps evidence of every file, clears and hides the account, and takes it off the directory and billing", async () => {
    const f = await reported("post");
    const { d, calls } = deps();
    await act(f.admin, f.reportId, "suspend", {}, d);
    expect(f.bans).toEqual([{ id: OWNER, ban: SUSPENSION_BAN }]);
    const fns = f.rpcs.map((r) => r.fn);
    expect(fns).toEqual(
      expect.arrayContaining([
        "revoke_user_sessions",
        "account_storage_paths",
        "record_report_action",
      ]),
    );
    // Every file of the account was copied before anything was deleted.
    const all = [
      ...POST_FILES,
      `${OWNER}/2-cover.jpg`,
      `avatars/${OWNER}/a.png`,
      `${OWNER}/stories/1.jpg`,
    ];
    for (const p of all) {
      expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(f.reportId, p)), p).toBe(true);
    }
    expect(f.db.profiles!.find((p) => p.id === OWNER)).toMatchObject({
      display_name: "Suspended account",
      bio: null,
      avatar_url: null,
      disabled: true,
    });
    expect(f.db.account_suspensions).toEqual([
      expect.objectContaining({ user_id: OWNER, report_id: f.reportId, suspended_by: MOD }),
    ]);
    expect(f.db.posts).toHaveLength(0);
    expect(f.db.stories).toHaveLength(0);
    expect(f.db.comments).toHaveLength(0);
    // The reported files are gone now; the rest are queued for the cleanup worker.
    for (const p of POST_FILES) expect(f.storage[PUBLIC_BUCKET]!.has(p)).toBe(false);
    expect(f.db.storage_cleanup_queue!.map((q) => q.path).sort()).toEqual(
      [`${OWNER}/2-cover.jpg`, `avatars/${OWNER}/a.png`, `${OWNER}/stories/1.jpg`].sort(),
    );
    expect(calls).toEqual([`directory:${OWNER}:suspended`, `billing:${OWNER}`]);
    expect(await suspendedIds(f.admin, [OWNER, OTHER])).toEqual(new Set([OWNER]));
    const detail = String((f.db.content_reports![0]!.history as Row[])[0]!.detail);
    expect(detail).toContain("billing stopped");
  });

  // AD-SPEC 7.4: a brand's Ad Manager copy of the creator's work (migration 0023).
  const AD = "e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7";
  const AD_FILE = `c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1/${AD}/media-0-0a1b2c3d.mp4`;
  const withAdCopy = () => {
    const s = seed() as ReturnType<typeof seed> & Record<string, Row[]>;
    s.brand_ad_copies = [
      {
        asset_id: AD,
        sokosauti_brand_user_id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1",
        creator_id: OWNER,
        source_post_id: POST,
        files: [{ role: "media", index: 0, path: AD_FILE, source: POST_FILES[1] }],
        status: "ready",
        hold_until: null,
        notice_reason: null,
        notice_sent_at: null,
        notice_attempts: 0,
      },
    ];
    return s;
  };

  it("remove copies a brand's Ad Manager copy of the post into evidence, then purges it for SokoSauti", async () => {
    const f = await reported("post", "child_safety", withAdCopy());
    f.storage["brand-ads"]!.add(AD_FILE);
    await act(f.admin, f.reportId, "remove");
    expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(f.reportId, `brand-ads:${AD_FILE}`))).toBe(
      true,
    );
    expect(f.storage["brand-ads"]!.has(AD_FILE)).toBe(false);
    expect(f.db.brand_ad_copies![0]).toMatchObject({
      status: "purged",
      purged_reason: "child_safety",
      notice_reason: "child_safety",
      notice_report_id: f.reportId,
    });
    // The purge ran before the post row went.
    const order = f.rpcs.map((r) => r.fn);
    expect(order).toContain("purge_brand_ad_copy");
    const detail = String((f.db.content_reports![0]!.history as Row[])[0]!.detail);
    expect(detail).toContain(
      "1 brand ad copies copied to evidence and deleted; SokoSauti not told yet",
    );
    expect(f.db.content_reports![0]!.evidence_copies).toContain(
      evidenceDest(f.reportId, `brand-ads:${AD_FILE}`),
    );
  });

  it("remove keeps a brand's copy whose evidence copy failed, holds it from every other purge, and says so", async () => {
    const f = await reported("post", "sexual", withAdCopy());
    f.storage["brand-ads"]!.add(AD_FILE);
    f.flags.copyFails.add(AD_FILE);
    await act(f.admin, f.reportId, "remove");
    expect(f.storage["brand-ads"]!.has(AD_FILE)).toBe(true);
    expect(f.db.brand_ad_copies![0]!.status).toBe("ready");
    expect(Date.parse(String(f.db.brand_ad_copies![0]!.hold_until))).toBeGreaterThan(Date.now());
    const detail = String((f.db.content_reports![0]!.history as Row[])[0]!.detail);
    expect(detail).toContain("1 brand ad copies KEPT because their evidence copy failed");
  });

  it("suspend purges every brand copy of the account (creator_suspended), and holds a suspended brand's ads", async () => {
    const s = withAdCopy();
    s.brand_identities = [{ user_id: OWNER, sokosauti_brand_user_id: "sok-brand-1" }];
    const f = await reported("post", "sexual", s);
    f.storage["brand-ads"]!.add(AD_FILE);
    const { d, calls } = deps();
    d.holdBrandAds = async (id, on) => (calls.push(`hold:${id}:${on}`), true);
    await act(f.admin, f.reportId, "suspend", {}, d);
    expect(f.db.brand_ad_copies![0]).toMatchObject({
      status: "purged",
      purged_reason: "creator_suspended",
      notice_reason: "creator_suspended",
    });
    expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(f.reportId, `brand-ads:${AD_FILE}`))).toBe(
      true,
    );
    expect(calls).toContain("hold:sok-brand-1:true");
    const detail = String((f.db.content_reports![0]!.history as Row[])[0]!.detail);
    expect(detail).toContain("the brand's SokoSauti ads held");
    expect(detail).toContain("1 brand ad copies copied to evidence and deleted");
  });

  it("suspend holds the brand copies before the directory hide, so SokoSauti's purge waits for the evidence copy", async () => {
    const f = await reported("post", "child_safety", withAdCopy());
    f.storage["brand-ads"]!.add(AD_FILE);
    const { d, calls } = deps();
    const answers: string[] = [];
    d.hideInDirectory = async (id, reason) => {
      calls.push(`directory:${id}:${reason}`);
      // SokoSauti hears the hide, blocks the ad file and asks for it to be deleted (asset.delete).
      const ads = await import("../../src/lib/brand-ads.server");
      try {
        await ads.purgeCopy(f.admin, AD, "admin");
        answers.push("purged");
      } catch (e) {
        answers.push(e instanceof ads.HeldForReport ? "held_for_report" : String(e));
      }
      return true;
    };
    await act(f.admin, f.reportId, "suspend", {}, d);
    expect(answers).toEqual(["held_for_report"]);
    expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(f.reportId, `brand-ads:${AD_FILE}`))).toBe(
      true,
    );
    expect(f.db.brand_ad_copies![0]).toMatchObject({
      status: "purged",
      purged_reason: "child_safety",
      notice_reason: "child_safety",
      hold_until: null,
    });
  });

  it("before migration 0023 a takedown is as before: no brand copies, no line in the history", async () => {
    const f = await reported("post");
    await act(f.admin, f.reportId, "remove");
    const detail = String((f.db.content_reports![0]!.history as Row[])[0]!.detail);
    expect(detail).not.toContain("brand ad");
  });

  it("repeating the suspension steps is safe", async () => {
    const f = await reported("post");
    await act(f.admin, f.reportId, "suspend");
    await act(f.admin, f.reportId, "suspend");
    expect(f.db.account_suspensions).toHaveLength(1);
    expect((f.db.content_reports![0]!.history as Row[]).map((h) => h.action)).toEqual([
      "suspended",
      "suspended",
    ]);
  });

  it("suspend in a chat takes a member of that chat, never the reporter or an outsider", async () => {
    const { admin, db, reportId } = await reported("conversation");
    await expect(act(admin, reportId, "suspend", { user_id: OTHER })).rejects.toThrow(
      /not in the reported chat/,
    );
    await expect(act(admin, reportId, "suspend", { user_id: REPORTER })).rejects.toThrow(
      /not in the reported chat/,
    );
    await act(admin, reportId, "suspend", { user_id: OWNER });
    expect(db.account_suspensions!.map((s) => s.user_id)).toEqual([OWNER]);
  });

  it("a moderator can't suspend their own account", async () => {
    const f = fakeAdmin(seed());
    const r = await file(f, {
      target_type: "profile",
      target_id: OWNER,
      reason: "other",
      details: null,
    });
    await expect(
      actOnReport(f.admin, OWNER, {
        report_id: r.id as string,
        action: "suspend",
        note: null,
        authority_reference: null,
      }),
    ).rejects.toThrow(/your own account/);
  });

  it("recording a report to the authorities needs its reference, for any reason", async () => {
    const { admin, db, reportId } = await reported("post", "sexual");
    await expect(
      act(admin, reportId, "report_to_authorities", { authority_reference: "  " }),
    ).rejects.toThrow(/reference/);
    await act(admin, reportId, "report_to_authorities", {
      authority_reference: "OB 12/29/10/2026",
    });
    expect(db.content_reports![0]).toMatchObject({
      action_taken: "reported_to_authorities",
      authority_reference: "OB 12/29/10/2026",
    });
  });

  it("escalate makes an open report a child-safety report, once", async () => {
    const { admin, db, reportId } = await reported("post", "sexual");
    await act(admin, reportId, "escalate");
    expect(db.content_reports![0]).toMatchObject({ reason: "child_safety", status: "open" });
    await expect(act(admin, reportId, "escalate")).rejects.toThrow(/already a child safety/);
  });

  it("dismiss deletes the copies and the copy of the item; a dismissed report takes no more actions", async () => {
    const { admin, db, storage, reportId } = await reported();
    await act(admin, reportId, "dismiss");
    expect(db.content_reports![0]).toMatchObject({
      status: "dismissed",
      evidence_copies: [],
      snapshot: { redacted: true },
    });
    expect(storage[EVIDENCE_BUCKET]!.size).toBe(0);
    for (const a of ["remove", "suspend", "escalate", "dismiss"] as const) {
      await expect(act(admin, reportId, a), a).rejects.toThrow(/dismissed/);
    }
    // The public files were not touched.
    for (const p of POST_FILES) expect(storage[PUBLIC_BUCKET]!.has(p)).toBe(true);
  });

  it("an actioned report can't be dismissed", async () => {
    const { admin, reportId } = await reported();
    await act(admin, reportId, "remove");
    await expect(act(admin, reportId, "dismiss")).rejects.toThrow(/no longer open/);
  });

  it("one action at a time: a dismiss is refused while another action holds the lease", async () => {
    const f = await reported("post");
    const row = f.db.content_reports![0]!;
    row.working_until = new Date(Date.now() + 60_000).toISOString();
    row.working_token = "suspension";
    const copies = [...f.storage[EVIDENCE_BUCKET]!];
    await expect(act(f.admin, f.reportId, "dismiss")).rejects.toThrow(/still running/);
    expect([...f.storage[EVIDENCE_BUCKET]!]).toEqual(copies);
    expect(row).toMatchObject({ status: "open", working_token: "suspension" });
    // Once that lease has run out, the dismissal goes ahead.
    row.working_until = new Date(Date.now() - 1000).toISOString();
    await act(f.admin, f.reportId, "dismiss");
    expect(row).toMatchObject({ status: "dismissed", working_until: null, working_token: null });
  });

  it("every action gives its lease back, also when it fails", async () => {
    const f = await reported("post");
    const row = f.db.content_reports![0]!;
    await act(f.admin, f.reportId, "remove");
    expect(row.working_until).toBeNull();
    await expect(act(f.admin, f.reportId, "report_to_authorities")).rejects.toThrow(/reference/);
    expect(row.working_until).toBeNull();
    const claims = f.rpcs.filter((r) => r.fn === "claim_report_action").length;
    const releases = f.rpcs.filter((r) => r.fn === "release_report_action").length;
    expect(releases).toBe(claims);
  });

  it("remove keeps a file it couldn't copy as owed, and the repeat takes it down", async () => {
    const f = fakeAdmin(seed(), publicFiles());
    f.flags.copyFails.add(POST_FILES[0]!);
    const r = await file(f);
    await act(f.admin, r.id as string, "remove");
    const row = f.db.content_reports![0]!;
    expect(row.pending_files).toEqual([POST_FILES[0]]);
    expect(f.storage[PUBLIC_BUCKET]!.has(POST_FILES[0]!)).toBe(true);
    // The post is gone, but the repeat still reaches the file.
    f.flags.copyFails.clear();
    await act(f.admin, r.id as string, "remove");
    expect(f.storage[PUBLIC_BUCKET]!.has(POST_FILES[0]!)).toBe(false);
    expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(r.id as string, POST_FILES[0]!))).toBe(
      true,
    );
    expect(row.pending_files).toEqual([]);
  });

  it("a suspension keeps a helper's trailer owed when its copy fails; the repeat reaches it with the posts gone", async () => {
    const s = seed();
    const trailer = `${OTHER}/9-norm.mp4`;
    s.posts[1]!.trailer_url = trailer;
    const f = await reported("post", "child_safety", s);
    f.storage[PUBLIC_BUCKET]!.add(trailer);
    f.flags.copyFails.add(trailer);
    await act(f.admin, f.reportId, "suspend");
    const row = f.db.content_reports![0]!;
    expect(row.pending_files).toEqual([trailer]);
    expect(f.db.posts).toHaveLength(0);
    expect(String((row.history as Row[])[0]!.detail)).toMatch(/1 files LEFT PUBLIC/);
    f.flags.copyFails.clear();
    await act(f.admin, f.reportId, "suspend");
    expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(f.reportId, trailer))).toBe(true);
    expect(f.db.storage_cleanup_queue!.map((q) => q.path)).toContain(trailer);
    expect(row.pending_files).toEqual([]);
  });

  it(`a suspension reads every file page by page and copies ${ACCOUNT_EVIDENCE_LIMIT} a run until none is owed`, async () => {
    const f = await reported("post");
    const bulk = Array.from(
      { length: 2500 },
      (_, i) => `${OWNER}/bulk/${String(i).padStart(4, "0")}.jpg`,
    );
    for (const b of bulk) f.storage[PUBLIC_BUCKET]!.add(b);
    const row = f.db.content_reports![0]!;
    const owed: number[] = [];
    for (let run = 0; run < 3; run++) {
      const before = f.rpcs.filter((r) => r.fn === "account_storage_paths").length;
      await act(f.admin, f.reportId, "suspend");
      const pages = f.rpcs.filter((r) => r.fn === "account_storage_paths").length - before;
      expect(pages).toBeGreaterThanOrEqual(2);
      owed.push((row.pending_files as string[]).length);
    }
    expect(owed[0]).toBeGreaterThan(1000);
    expect(owed[2]).toBe(0);
    expect(String((row.history as Row[])[0]!.detail)).toMatch(/over the 1000-file limit per run/);
    for (const b of bulk) {
      expect(f.storage[EVIDENCE_BUCKET]!.has(evidenceDest(f.reportId, b)), b).toBe(true);
    }
    const queued = new Set(f.db.storage_cleanup_queue!.map((q) => q.path));
    expect(bulk.every((b) => queued.has(b))).toBe(true);
  });

  it("an action that lost its lease stops before deleting anything, and the report can't be dismissed after it", async () => {
    const f = await reported("post");
    const { d, calls } = deps();
    f.flags.leaseLost = true;
    await expect(act(f.admin, f.reportId, "suspend", {}, d)).rejects.toThrow(/took too long/);
    // Suspended, hidden and billing stopped first; nothing of the account deleted.
    expect(f.db.account_suspensions!.map((x) => x.user_id)).toEqual([OWNER]);
    expect(calls).toEqual([`directory:${OWNER}:suspended`, `billing:${OWNER}`]);
    expect(f.db.posts).toHaveLength(2);
    for (const p of POST_FILES) expect(f.storage[PUBLIC_BUCKET]!.has(p)).toBe(true);
    const row = f.db.content_reports![0]!;
    expect(row.takedown_started_at).toEqual(expect.any(String));
    f.flags.leaseLost = false;
    const copies = [...f.storage[EVIDENCE_BUCKET]!];
    await expect(act(f.admin, f.reportId, "dismiss")).rejects.toThrow(/already taken down/);
    expect([...f.storage[EVIDENCE_BUCKET]!]).toEqual(copies);
    expect(row.status).toBe("open");
  });

  it("a failed file step never leaves the account listed or billed", async () => {
    const f = await reported("post");
    const { d, calls } = deps();
    f.flags.listFails = true;
    await expect(act(f.admin, f.reportId, "suspend", {}, d)).rejects.toThrow(/statement timeout/);
    expect(calls).toEqual([`directory:${OWNER}:suspended`, `billing:${OWNER}`]);
    expect(f.db.posts).toHaveLength(2);
  });

  it("a report of a suspended account can't be dismissed, whichever report suspended it", async () => {
    const f = await reported("post");
    const other = await file(f, {
      target_type: "comment",
      target_id: COMMENT,
      reason: "sexual",
      details: null,
    });
    await act(f.admin, f.reportId, "suspend");
    await expect(act(f.admin, other.id as string, "dismiss")).rejects.toThrow(
      /reported account is suspended/,
    );
  });

  it("removing a chat message marks the takedown, so the copy of the chat can't be dismissed", async () => {
    const { admin, db, reportId } = await reported("conversation");
    await act(admin, reportId, "remove", { message_id: MSG });
    expect(db.content_reports![0]!.takedown_started_at).toEqual(expect.any(String));
  });

  it("suspending a second chat member keeps what the first one still owes", async () => {
    const s = seed();
    s.conversations[0]!.is_group = true;
    s.conversation_participants.push({ conversation_id: CONV, user_id: OTHER });
    const f = await reported("conversation", "sexual", s);
    f.storage[PUBLIC_BUCKET]!.add(`${OTHER}/o.jpg`);
    f.flags.copyFails.add(`${OWNER}/2-cover.jpg`);
    await act(f.admin, f.reportId, "suspend", { user_id: OWNER });
    const row = f.db.content_reports![0]!;
    expect(row.pending_files).toEqual([`${OWNER}/2-cover.jpg`]);
    await act(f.admin, f.reportId, "suspend", { user_id: OTHER });
    expect(row.pending_files).toEqual([`${OWNER}/2-cover.jpg`]);
    expect(f.db.storage_cleanup_queue!.map((q) => q.path)).toContain(`${OTHER}/o.jpg`);
    // The repeat for the first member still reaches it.
    f.flags.copyFails.clear();
    await act(f.admin, f.reportId, "suspend", { user_id: OWNER });
    expect(row.pending_files).toEqual([]);
  });

  it("a file already gone from storage is noted once, never owed", async () => {
    const f = await reported("post");
    f.db.posts!.find((p) => p.id === POST)!.cover_url = `${OWNER}/1-new.jpg`;
    await act(f.admin, f.reportId, "remove");
    const row = f.db.content_reports![0]!;
    expect(row.pending_files).toEqual([]);
    expect(String((row.history as Row[])[0]!.detail)).toMatch(/1 files were already gone/);
  });

  it("Dismiss also deletes copies in the report's folder that no list names", async () => {
    const f = await reported("post", "sexual");
    const stray = `reports/${f.reportId}/abc-left-by-a-cut-off-action.jpg`;
    f.storage[EVIDENCE_BUCKET]!.add(stray);
    f.storage[EVIDENCE_BUCKET]!.add("reports/another-report/keep.jpg");
    await act(f.admin, f.reportId, "dismiss");
    expect(f.storage[EVIDENCE_BUCKET]!.has(stray)).toBe(false);
    expect([...f.storage[EVIDENCE_BUCKET]!]).toEqual(["reports/another-report/keep.jpg"]);
  });

  it("a repeat that loses its lease to a Dismiss leaves no copies behind, and the reporter gets a new report", async () => {
    const f = await reported("post", "sexual");
    const firstId = f.reportId;
    // The post now shows a new file, so the repeat copies it.
    f.storage[PUBLIC_BUCKET]!.add(`${OWNER}/1-new.jpg`);
    f.db.posts!.find((p) => p.id === POST)!.cover_url = `${OWNER}/1-new.jpg`;
    f.flags.leaseLost = true;
    f.flags.onLeaseLost = (r) => {
      // A moderator's Dismiss ran while the repeat was copying.
      r.status = "dismissed";
      r.evidence_copies = [];
      r.working_token = "dismiss";
      for (const c of [...f.storage[EVIDENCE_BUCKET]!]) {
        if (c.startsWith(`reports/${firstId}/`) && !c.includes("1-new")) {
          f.storage[EVIDENCE_BUCKET]!.delete(c);
        }
      }
    };
    const again = await file(f, {
      target_type: "post",
      target_id: POST,
      reason: "sexual",
      details: "it's back",
    });
    f.flags.leaseLost = false;
    f.flags.onLeaseLost = null;
    expect(again.id).not.toBe(firstId);
    const leftovers = [...f.storage[EVIDENCE_BUCKET]!].filter((c) =>
      c.startsWith(`reports/${firstId}/`),
    );
    expect(leftovers).toEqual([]);
  });

  it("Dismiss sweeps once more after recording, for a copy a cut-off action landed meanwhile", async () => {
    const f = await reported("post", "sexual");
    const late = `reports/${f.reportId}/late-upload.jpg`;
    f.flags.onRecord = () => {
      f.storage[EVIDENCE_BUCKET]!.add(late);
    };
    await act(f.admin, f.reportId, "dismiss");
    f.flags.onRecord = null;
    expect(f.storage[EVIDENCE_BUCKET]!.has(late)).toBe(false);
  });

  it("Clear profile sends 'cleared' when the suspension can't be checked, and says so", async () => {
    const f = await reported("profile");
    const { d, calls } = deps();
    const from = f.admin.from.bind(f.admin);
    (f.admin as unknown as { from: unknown }).from = (table: string) =>
      table === "account_suspensions"
        ? { select: () => ({ in: async () => ({ data: null, error: { message: "timeout" } }) }) }
        : from(table);
    await act(f.admin, f.reportId, "remove", {}, d);
    expect(calls).toEqual([`directory:${OWNER}:cleared`]);
    expect(String((f.db.content_reports![0]!.history as Row[]).at(-1)!.detail)).toMatch(
      /suspension check failed/,
    );
  });

  it("Clear profile on a suspended account keeps SokoSauti's reason 'suspended'", async () => {
    const f = await reported("profile");
    f.db.account_suspensions!.push({ user_id: OWNER, report_id: "other" });
    const { d, calls } = deps();
    await act(f.admin, f.reportId, "remove", {}, d);
    expect(calls).toEqual([`directory:${OWNER}:suspended`]);
  });

  it("clearing a profile and suspending hide the listing (never delete it)", async () => {
    const f = await reported("profile");
    const { d, calls } = deps();
    await act(f.admin, f.reportId, "remove", {}, d);
    expect(calls).toEqual([`directory:${OWNER}:cleared`]);
    expect(String((f.db.content_reports![0]!.history as Row[])[0]!.detail)).toMatch(
      /listing hidden/,
    );
  });

  it("refuses sign-in and billing when a suspension can't be checked", async () => {
    const broken = {
      from: () => ({
        select: () => ({
          in: async () => ({ data: null, error: { message: "timeout" } }),
        }),
      }),
    } as unknown as SupabaseClient;
    await expect(suspendedIdsStrict(broken, [OWNER])).rejects.toBeTruthy();
    await expect(refuseIfSuspended(broken, OWNER)).rejects.toThrow(/Couldn't check/);
  });

  it("evidence links are short-lived signed links to the private copies", async () => {
    const { admin } = fakeAdmin(seed());
    expect(await evidenceLinks(admin, ["reports/r/0-a.jpg"])).toEqual([
      `https://signed/${EVIDENCE_BUCKET}/reports/r/0-a.jpg?e=${EVIDENCE_URL_SECONDS}`,
    ]);
  });

  it("a failed suspension lookup hides no one", async () => {
    const broken = {
      from: () => ({
        select: () => ({
          in: async () => ({ data: null, error: { message: "relation does not exist" } }),
        }),
      }),
    } as unknown as SupabaseClient;
    expect(await suspendedIds(broken, [OWNER])).toEqual(new Set());
  });
});

describe("the safety email", () => {
  it("goes to the published safety inbox, support@sokosauti.com", async () => {
    const { TEMPLATES } = await import("../../src/lib/email-templates/registry");
    const { SAFETY_EMAIL } = await import("../../src/lib/reports");
    expect(SAFETY_EMAIL).toBe("support@sokosauti.com");
    expect(TEMPLATES["safety-report"]!.to).toBe(SAFETY_EMAIL);
  });
});
