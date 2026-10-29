// In-app reports (src/lib/reports.server.ts): what a report keeps (private evidence copies, the
// reported account's identity), who may report what, the hourly limit, repeat reports, and each
// moderator action. Runs against an in-memory stand-in for the service-role client: tables,
// storage buckets, the 0018 RPCs and Auth admin calls.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EVIDENCE_BUCKET,
  PUBLIC_BUCKET,
  REPORTS_PER_HOUR,
  ReportError,
  SUSPENSION_BAN,
  actOnReport,
  evidenceDest,
  evidenceLinks,
  externalEvidenceAllowed,
  isModerator,
  resolveReportTarget,
  storagePath,
  storeReportEvidence,
  submitReport,
  suspendedIds,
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
  };
  const bans: Array<{ id: string; ban: string }> = [];
  const rpcs: Array<{ fn: string; args: Row }> = [];
  const flags = { removeFails: false, rateLimitInDb: false, copyFails: new Set<string>() };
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
        return { data: null, error: null };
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
      select(_cols?: string, o?: { count?: string; head?: boolean }) {
        if (op === "insert") returning = true;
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

  const rpc = async (fn: string, args: Row) => {
    rpcs.push({ fn, args });
    if (fn === "record_report_action") {
      const r = (db.content_reports ?? []).find((x) => x.id === args._report_id);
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
    if (fn === "account_storage_paths") {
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
  return { admin: client as unknown as SupabaseClient, db, storage, bans, rpcs, flags };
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
    removeFromDirectory: async (id) => (calls.push(`directory:${id}`), true),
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
    expect(calls).toEqual([`directory:${OWNER}`]);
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
    expect(calls).toEqual([`directory:${OWNER}`, `billing:${OWNER}`]);
    expect(await suspendedIds(f.admin, [OWNER, OTHER])).toEqual(new Set([OWNER]));
    const detail = String((f.db.content_reports![0]!.history as Row[])[0]!.detail);
    expect(detail).toContain("billing stopped");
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

  it("evidence links are short-lived signed links to the private copies", async () => {
    const { admin } = fakeAdmin(seed());
    expect(await evidenceLinks(admin, ["reports/r/0-a.jpg"])).toEqual([
      `https://signed/${EVIDENCE_BUCKET}/reports/r/0-a.jpg?e=300`,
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
