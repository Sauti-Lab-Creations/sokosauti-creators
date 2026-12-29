import { beforeEach, describe, expect, it, vi } from "vitest";

// Your own story's two server functions (creators-social SPEC §8.4, §11 items 2 and 3) against a
// fake Supabase: listStoryViewers and deleteStory act on the caller's OWN story only, and the server
// decides it. Someone else's story (which RLS stories_select_connected may show the caller, so the
// fake hands it back even to a read filtered by owner) answers like a story that doesn't exist:
// nothing of it is read, deleted or removed from storage. No migration: the same tables and paths.

type Call = { table: string; admin: boolean; ops: Array<[string, ...unknown[]]> };
type Answer = { data?: unknown; count?: number | null; error?: unknown };
const calls: Call[] = [];
const removed: Array<{ bucket: string; paths: string[]; admin: boolean }> = [];
let answer: (c: Call) => Answer = () => ({ data: [] });
let removeAnswer: { error: unknown } = { error: null };

function client(admin: boolean) {
  return {
    from(table: string) {
      const call: Call = { table, admin, ops: [] };
      calls.push(call);
      const chain: Record<string, unknown> = {};
      for (const op of [
        "select",
        "eq",
        "neq",
        "in",
        "gt",
        "order",
        "limit",
        "contains",
        "delete",
        "upsert",
        "update",
        "insert",
      ]) {
        chain[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args]);
          return chain;
        };
      }
      chain.maybeSingle = () => Promise.resolve({ data: null, error: null, ...answer(call) });
      chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ error: null, ...answer(call) }).then(res, rej);
      return chain;
    },
    storage: {
      from(bucket: string) {
        return {
          remove(paths: string[]) {
            removed.push({ bucket, paths, admin });
            return Promise.resolve({ data: [], ...removeAnswer });
          },
        };
      },
    },
  };
}

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (d: unknown) => d;
    const builder = {
      middleware: () => builder,
      inputValidator: (v: (d: unknown) => unknown) => {
        validate = v;
        return builder;
      },
      handler:
        (fn: (a: { data: unknown; context: unknown }) => unknown) =>
        (arg: { data?: unknown; context: unknown }) =>
          fn({ data: validate(arg.data), context: arg.context }),
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: client(true) }));

const chat = await import("../../src/lib/chat.functions");
type Fn = (a: { data?: unknown; context: unknown }) => Promise<unknown>;
const ME = "11111111-1111-4111-8111-111111111111";
const WANJIKU = "22222222-2222-4222-8222-222222222222";
const MINE = "aaaaaaaa-0000-4000-8000-000000000001";
const HERS = "bbbbbbbb-0000-4000-8000-000000000002";
const call = (fn: unknown, data?: unknown) =>
  (fn as Fn)({ data, context: { supabase: client(false), userId: ME } });

const url = (path: string) =>
  `https://p.supabase.co/storage/v1/object/public/creator-media/${path}`;
const ROWS: Record<string, { id: string; user_id: string; media_url: string }> = {
  [MINE]: { id: MINE, user_id: ME, media_url: url(`${ME}/stories/1730000000000.jpg`) },
  [HERS]: { id: HERS, user_id: WANJIKU, media_url: url(`${WANJIKU}/stories/1730000000001.jpg`) },
};
const profile = (id: string, handle: string) => ({
  id,
  handle,
  display_name: handle,
  avatar_url: null,
  verified: false,
  is_premium: false,
});
const has = (c: Call, op: string, ...args: unknown[]) =>
  c.ops.some(([o, ...a]) => o === op && JSON.stringify(a) === JSON.stringify(args));
const idOf = (c: Call) => (c.ops.find(([o, k]) => o === "eq" && k === "id") ?? [])[2] as string;

/**
 * The fake database: `stories` answers by id only (a read filtered by owner still gets someone
 * else's row, as a careless query would), `story_views` has three views of your story (yours, and
 * two others), and nothing is reported.
 */
function world(over: (c: Call) => Answer | undefined = () => undefined) {
  answer = (c) => {
    const o = over(c);
    if (o) return o;
    if (c.table === "stories" && c.ops.some(([op]) => op === "delete")) return { count: 1 };
    if (c.table === "stories") return { data: ROWS[idOf(c)] ?? null };
    if (c.table === "story_views" && c.ops[0]?.[2]) return { count: 2 };
    if (c.table === "story_views") {
      return {
        data: [
          { viewer_id: "v-new", created_at: "2026-11-02T08:00:00Z" },
          { viewer_id: "v-old", created_at: "2026-11-02T07:00:00Z" },
        ],
      };
    }
    if (c.table === "profiles")
      return { data: [profile("v-new", "otieno"), profile("v-old", "leyla")] };
    if (c.table === "content_reports") return { data: [] };
    return { data: [] };
  };
}

const deletes = () => calls.filter((c) => c.ops.some(([o]) => o === "delete"));

beforeEach(() => {
  calls.length = 0;
  removed.length = 0;
  removeAnswer = { error: null };
  world();
});

describe("listStoryViewers: your own story only", () => {
  it("lists who viewed your story, newest first, your own view left out, with an exact count", async () => {
    const out = (await call(chat.listStoryViewers, { story_id: MINE })) as Awaited<
      ReturnType<typeof chat.listStoryViewers>
    >;
    expect(out.count).toBe(2);
    expect(out.viewers.map((v) => [v.peer.handle, v.seen_at])).toEqual([
      ["otieno", "2026-11-02T08:00:00Z"],
      ["leyla", "2026-11-02T07:00:00Z"],
    ]);
    const read = calls.find((c) => c.table === "stories")!;
    expect(read.admin).toBe(false);
    expect(has(read, "eq", "id", MINE)).toBe(true);
    expect(has(read, "eq", "user_id", ME)).toBe(true);
    const views = calls.filter((c) => c.table === "story_views");
    expect(views).toHaveLength(2);
    for (const v of views) {
      expect(v.admin).toBe(false);
      expect(has(v, "eq", "story_id", MINE)).toBe(true);
      expect(has(v, "neq", "viewer_id", ME)).toBe(true);
    }
    expect(has(views[1]!, "order", "created_at", { ascending: false })).toBe(true);
    expect(has(views[1]!, "limit", chat.STORY_VIEWERS_LIMIT)).toBe(true);
  });

  it("never lists the viewers of someone else's story, even when the read hands it back", async () => {
    await expect(call(chat.listStoryViewers, { story_id: HERS })).rejects.toThrow(
      "Story not found",
    );
    expect(calls.map((c) => c.table)).toEqual(["stories"]);
  });

  it("answers a story that doesn't exist (or expired) the same way, reading nothing more", async () => {
    world((c) => (c.table === "stories" ? { data: null } : undefined));
    await expect(call(chat.listStoryViewers, { story_id: MINE })).rejects.toThrow(
      "Story not found",
    );
    expect(calls.map((c) => c.table)).toEqual(["stories"]);
  });

  it("refuses a story id that isn't one, before reading anything", () => {
    expect(() => call(chat.listStoryViewers, { story_id: "x' or 1=1" })).toThrow();
    expect(() => call(chat.deleteStory, { story_id: "" })).toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("deleteStory: your own story only, the row and its file", () => {
  it("deletes your story by id and owner with your own client, then removes its file", async () => {
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: true, file: "removed" });
    const [del] = deletes();
    expect(del!.table).toBe("stories");
    expect(del!.admin).toBe(false);
    expect(has(del!, "delete", { count: "exact" })).toBe(true);
    expect(has(del!, "eq", "id", MINE)).toBe(true);
    expect(has(del!, "eq", "user_id", ME)).toBe(true);
    expect(removed).toEqual([
      { bucket: "creator-media", paths: [`${ME}/stories/1730000000000.jpg`], admin: false },
    ]);
    // The holds are read (service role, read only) before the file goes.
    const reports = calls.filter((c) => c.table === "content_reports");
    expect(reports.map((c) => c.admin)).toEqual([true, true]);
    expect(reports.every((c) => !c.ops.some(([o]) => o === "delete" || o === "update"))).toBe(true);
  });

  it("never deletes someone else's story or its file, even when the read hands it back", async () => {
    expect(await call(chat.deleteStory, { story_id: HERS })).toEqual({ ok: false, reason: "gone" });
    expect(deletes()).toHaveLength(0);
    expect(removed).toHaveLength(0);
    expect(calls.map((c) => c.table)).toEqual(["stories"]);
  });

  it("answers a story already gone the same way, deleting nothing", async () => {
    world((c) => (c.table === "stories" ? { data: null } : undefined));
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: false, reason: "gone" });
    expect(deletes()).toHaveLength(0);
    expect(removed).toHaveLength(0);
  });

  it("says a suspended account can't delete (0019) and leaves the file", async () => {
    world((c) =>
      c.table === "stories" && c.ops.some(([o]) => o === "delete")
        ? { error: { code: "42501", message: "account_suspended" } }
        : undefined,
    );
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({
      ok: false,
      reason: "refused",
    });
    expect(removed).toHaveLength(0);
  });

  it("removes no file when no row was deleted (a race), and fails loudly on a failed delete", async () => {
    world((c) =>
      c.table === "stories" && c.ops.some(([o]) => o === "delete") ? { count: 0 } : undefined,
    );
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: false, reason: "gone" });
    expect(removed).toHaveLength(0);
    world((c) =>
      c.table === "stories" && c.ops.some(([o]) => o === "delete")
        ? { error: { code: "500", message: "boom" } }
        : undefined,
    );
    await expect(call(chat.deleteStory, { story_id: MINE })).rejects.toThrow(
      "Couldn't delete the story",
    );
    expect(removed).toHaveLength(0);
  });

  it("removes only a file in your own stories folder", async () => {
    for (const media of [
      url(`${WANJIKU}/stories/1730000000001.jpg`),
      url(`${ME}/posts/1.jpg`),
      url(`${ME}/stories/../posts/1.jpg`),
      "https://elsewhere.example/a.jpg",
    ]) {
      world((c) =>
        c.table === "stories" && !c.ops.some(([o]) => o === "delete")
          ? { data: { ...ROWS[MINE]!, media_url: media } }
          : undefined,
      );
      removed.length = 0;
      expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: true, file: "kept" });
      expect(removed).toHaveLength(0);
    }
  });

  it("keeps the file while a report may still need it", async () => {
    // An open report about the story.
    world((c) =>
      c.table === "content_reports" && has(c, "eq", "target_id", MINE)
        ? { data: [{ id: "r1" }] }
        : undefined,
    );
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: true, file: "kept" });
    // A child-safety report (any status but dismissed) that lists the file.
    world((c) =>
      c.table === "content_reports" && c.ops.some(([o]) => o === "contains")
        ? { data: [{ reason: "child_safety", status: "actioned" }] }
        : undefined,
    );
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: true, file: "kept" });
    expect(removed).toHaveLength(0);
    const listing = calls.find(
      (c) => c.table === "content_reports" && c.ops.some(([o]) => o === "contains"),
    )!;
    expect(has(listing, "contains", "evidence_paths", [`${ME}/stories/1730000000000.jpg`])).toBe(
      true,
    );
    expect(has(listing, "neq", "status", "dismissed")).toBe(true);
  });

  it("keeps the file when the holds can't be read, and still deletes", async () => {
    world((c) => (c.table === "content_reports" ? { error: { message: "down" } } : undefined));
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: true, file: "failed" });
    expect(removed).toHaveLength(0);
    // Nothing is queued while a hold can't be ruled out: the worker doesn't ask about reports.
    expect(calls.filter((c) => c.table === "storage_cleanup_queue")).toHaveLength(0);
  });

  it("queues a file storage refused for the cleanup worker, never for a suspended account", async () => {
    const PATH = `${ME}/stories/1730000000000.jpg`;
    const queued = () => calls.filter((c) => c.table === "storage_cleanup_queue");
    removeAnswer = { error: { message: "denied" } };
    expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({ ok: true, file: "queued" });
    const [row] = queued();
    expect(row!.admin).toBe(true);
    expect(
      has(row!, "upsert", [{ bucket_id: "creator-media", path: PATH }], {
        onConflict: "bucket_id,path",
        ignoreDuplicates: true,
      }),
    ).toBe(true);
    const asked = calls.find((c) => c.table === "account_suspensions")!;
    expect(asked.admin).toBe(true);
    expect(has(asked, "in", "user_id", [ME])).toBe(true);

    // Suspended (or the check fails): the file stays where it is, as evidence.
    for (const answer of [{ data: [{ user_id: ME }] }, { error: { message: "down" } }]) {
      calls.length = 0;
      world((c) => (c.table === "account_suspensions" ? answer : undefined));
      expect(await call(chat.deleteStory, { story_id: MINE })).toEqual({
        ok: true,
        file: "failed",
      });
      expect(queued()).toHaveLength(0);
    }
  });
});

describe("ownStoryPath", () => {
  it("is a file directly in the caller's own stories folder", () => {
    expect(chat.ownStoryPath(ME, `${ME}/stories/1730000000000.jpg`)).toBe(true);
    expect(chat.ownStoryPath(ME, `${ME}/stories/1730000000000.mp4`)).toBe(true);
    for (const p of [
      null,
      "",
      `${WANJIKU}/stories/1.jpg`,
      `${ME}/stories/`,
      `${ME}/stories/a/b.jpg`,
      `${ME}/stories/..`,
      `${ME}/stories//x.jpg`,
      `${ME}/storiesx/1.jpg`,
      `${ME}/stories/a,b.jpg`,
      `x/${ME}/stories/1.jpg`,
    ]) {
      expect([p, chat.ownStoryPath(ME, p)]).toEqual([p, false]);
    }
  });
});
