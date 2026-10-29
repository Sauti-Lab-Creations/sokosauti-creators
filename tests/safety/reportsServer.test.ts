// In-app reports (src/lib/reports.server.ts): what a report keeps, who may report what, the hourly
// limit, the one-open-report rule, and each moderator action. Runs against an in-memory stand-in
// for the service-role client.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  REPORTS_PER_HOUR,
  ReportError,
  SUSPENSION_BAN,
  actOnReport,
  isModerator,
  resolveReportTarget,
  storagePath,
  submitReport,
  suspendedIds,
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

/** A small in-memory PostgREST stand-in: enough of the builder for reports.server.ts. */
function fakeAdmin(seed: Record<string, Row[]>, opts: { uniqueOpen?: boolean } = {}) {
  const db: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(seed)) db[k] = v.map((r) => ({ ...r }));
  const bans: Array<{ id: string; ban: string }> = [];
  let seq = 0;

  function builder(table: string) {
    const rows = () => (db[table] ??= []);
    const filters: Filter[] = [];
    let op: "select" | "insert" | "update" | "delete" | "upsert" = "select";
    let payload: Row | null = null;
    let onConflict: string | null = null;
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
          ...payload,
        };
        if (table === "content_reports" && opts.uniqueOpen !== false) {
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
        const key = onConflict ?? "id";
        const i = rows().findIndex((r) => r[key] === payload![key]);
        if (i >= 0) rows()[i] = { ...rows()[i], ...payload };
        else rows().push({ ...payload });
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
      upsert(row: Row, o?: { onConflict?: string }) {
        op = "upsert";
        payload = row;
        onConflict = o?.onConflict ?? null;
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
      gte(col: string, v: string) {
        filters.push((r) => String(r[col]) >= v);
        return b;
      },
      in(col: string, vs: unknown[]) {
        filters.push((r) => vs.includes(r[col]));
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

  const client = {
    from: (t: string) => builder(t),
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: { ban_duration: string }) => {
          bans.push({ id, ban: attrs.ban_duration });
          return { data: {}, error: null };
        },
      },
    },
  };
  return { admin: client as unknown as SupabaseClient, db, bans };
}

const seed = () => ({
  posts: [
    {
      id: POST,
      creator_id: OWNER,
      type: "Photo",
      title: "Sunset",
      caption: "hello",
      cover_url: `${OWNER}/1-cover.jpg`,
      media_url: null,
      trailer_url: `${OWNER}/1-norm.mp4`,
      slides: [`${OWNER}/1-a.jpg`, `${OWNER}/1-cover.jpg`],
      created_at: "2026-10-01T00:00:00Z",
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
      bio: "",
      avatar_url: `${PUBLIC}avatars/${OWNER}/a.png`,
      cover_url: null,
    },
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
});

describe("storagePath", () => {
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
});

describe("resolveReportTarget", () => {
  it("keeps a copy of a post and every storage path it uses, once each", async () => {
    const { admin } = fakeAdmin(seed());
    const t = await resolveReportTarget(admin, REPORTER, "post", POST);
    expect(t.ownerId).toBe(OWNER);
    expect(t.snapshot).toMatchObject({ id: POST, caption: "hello" });
    expect(t.evidencePaths.sort()).toEqual([
      `${OWNER}/1-a.jpg`,
      `${OWNER}/1-cover.jpg`,
      `${OWNER}/1-norm.mp4`,
    ]);
  });

  it("reads a story's public URL as its storage path", async () => {
    const { admin } = fakeAdmin(seed());
    const t = await resolveReportTarget(admin, REPORTER, "story", STORY);
    expect(t.evidencePaths).toEqual([`${OWNER}/stories/1.jpg`]);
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
    const m = await resolveReportTarget(admin, REPORTER, "message", MSG);
    expect(m.ownerId).toBe(OWNER);
  });

  it("files a one-to-one chat against the other person, with its recent messages", async () => {
    const { admin } = fakeAdmin(seed());
    const t = await resolveReportTarget(admin, REPORTER, "conversation", CONV);
    expect(t.ownerId).toBe(OWNER);
    const snap = t.snapshot as { participants: string[]; messages: Row[] };
    expect(snap.participants.sort()).toEqual([OWNER, REPORTER].sort());
    expect(snap.messages.map((m) => m.id)).toEqual(["m2", MSG]);
  });

  it("needs no item for a general concern", async () => {
    const { admin } = fakeAdmin(seed());
    expect(await resolveReportTarget(admin, REPORTER, "other", null)).toEqual({
      ownerId: null,
      snapshot: {},
      evidencePaths: [],
    });
  });
});

describe("submitReport", () => {
  const input = {
    target_type: "post" as const,
    target_id: POST,
    reason: "child_safety" as const,
    details: "  please look  ",
  };

  it("stores the report with its copy, evidence paths and trimmed note", async () => {
    const { admin, db } = fakeAdmin(seed());
    const r = await submitReport(admin, REPORTER, input);
    expect(r.duplicate).toBe(false);
    const row = db.content_reports![0]!;
    expect(row).toMatchObject({
      reporter_id: REPORTER,
      target_type: "post",
      target_id: POST,
      target_owner_id: OWNER,
      reason: "child_safety",
      details: "please look",
    });
    expect((row.evidence_paths as string[]).length).toBe(3);
  });

  it("treats a second open report of the same item and reason as already sent", async () => {
    const { admin, db } = fakeAdmin(seed());
    await submitReport(admin, REPORTER, input);
    expect(await submitReport(admin, REPORTER, input)).toEqual({ id: null, duplicate: true });
    expect(db.content_reports).toHaveLength(1);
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

  it("counts only the last hour", async () => {
    const now = new Date("2026-10-29T12:00:00Z");
    const old = Array.from({ length: REPORTS_PER_HOUR }, (_, i) => ({
      id: `r${i}`,
      reporter_id: REPORTER,
      status: "dismissed",
      created_at: new Date(now.getTime() - 61 * 60_000 - i).toISOString(),
    }));
    const { admin } = fakeAdmin({ ...seed(), content_reports: old });
    expect((await submitReport(admin, REPORTER, input, now)).duplicate).toBe(false);
  });
});

describe("moderation", () => {
  async function reported(type: "post" | "comment" | "profile" = "post") {
    const f = fakeAdmin(seed());
    const id = type === "post" ? POST : type === "comment" ? COMMENT : OWNER;
    const r = await submitReport(f.admin, REPORTER, {
      target_type: type,
      target_id: id,
      reason: "child_safety",
      details: null,
    });
    return { ...f, reportId: r.id as string };
  }

  it("knows moderators", async () => {
    const { admin } = fakeAdmin(seed());
    expect(await isModerator(admin, MOD)).toBe(true);
    expect(await isModerator(admin, REPORTER)).toBe(false);
  });

  it("remove deletes the reported row and closes the report as actioned", async () => {
    const { admin, db, reportId } = await reported("comment");
    const res = await actOnReport(admin, MOD, {
      report_id: reportId,
      action: "remove",
      note: " gone ",
      authority_reference: null,
    });
    expect(res).toEqual({ status: "actioned", action_taken: "removed" });
    expect(db.comments).toHaveLength(0);
    expect(db.content_reports![0]).toMatchObject({
      status: "actioned",
      action_taken: "removed",
      reviewed_by: MOD,
      admin_note: "gone",
    });
  });

  it("remove refuses a report with no single item", async () => {
    const { admin, reportId } = await reported("profile");
    await expect(
      actOnReport(admin, MOD, {
        report_id: reportId,
        action: "remove",
        note: null,
        authority_reference: null,
      }),
    ).rejects.toThrow(/Suspend the account instead/);
  });

  it("suspend bans sign-in, records the suspension and removes the account's posts, stories and comments", async () => {
    const { admin, db, bans, reportId } = await reported("post");
    await actOnReport(admin, MOD, {
      report_id: reportId,
      action: "suspend",
      note: null,
      authority_reference: null,
    });
    expect(bans).toEqual([{ id: OWNER, ban: SUSPENSION_BAN }]);
    expect(db.account_suspensions).toEqual([
      expect.objectContaining({ user_id: OWNER, report_id: reportId, suspended_by: MOD }),
    ]);
    expect(db.posts).toHaveLength(0);
    expect(db.stories).toHaveLength(0);
    expect(db.comments).toHaveLength(0);
    expect(await suspendedIds(admin, [OWNER, OTHER])).toEqual(new Set([OWNER]));
    // The report keeps its copy and evidence paths after the post is gone.
    expect((db.content_reports![0]!.evidence_paths as string[]).length).toBe(3);
  });

  it("a moderator can't suspend their own account", async () => {
    const f = fakeAdmin(seed());
    const r = await submitReport(f.admin, REPORTER, {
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

  it("recording a report to the authorities needs its reference", async () => {
    const { admin, db, reportId } = await reported();
    await expect(
      actOnReport(admin, MOD, {
        report_id: reportId,
        action: "report_to_authorities",
        note: null,
        authority_reference: "  ",
      }),
    ).rejects.toThrow(/reference/);
    await actOnReport(admin, MOD, {
      report_id: reportId,
      action: "report_to_authorities",
      note: null,
      authority_reference: "OB 12/29/10/2026",
    });
    expect(db.content_reports![0]).toMatchObject({
      action_taken: "reported_to_authorities",
      authority_reference: "OB 12/29/10/2026",
    });
  });

  it("dismiss closes the report and lets the same person report the item again", async () => {
    const { admin, db, reportId } = await reported();
    await actOnReport(admin, MOD, {
      report_id: reportId,
      action: "dismiss",
      note: null,
      authority_reference: null,
    });
    expect(db.content_reports![0]).toMatchObject({
      status: "dismissed",
      action_taken: "dismissed",
    });
    const again = await submitReport(admin, REPORTER, {
      target_type: "post",
      target_id: POST,
      reason: "child_safety",
      details: null,
    });
    expect(again.duplicate).toBe(false);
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
