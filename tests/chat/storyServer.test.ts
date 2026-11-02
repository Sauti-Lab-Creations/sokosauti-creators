import { beforeEach, describe, expect, it, vi } from "vitest";

// The story and chat server functions against a fake Supabase (creators-social SPEC §11 items 1,
// 4 and 5): listStories groups per person with your own first, plays oldest first, marks each
// story seen, says who may be messaged (a brand or someone you follow; two batched reads, never one
// per person) and counts your own stories' views without your own; markStorySeen never needs an
// UPDATE policy; listConversations tags brands with one read. No migration: the same tables.

type Call = { table: string; admin: boolean; ops: Array<[string, ...unknown[]]> };
const calls: Call[] = [];
let answer: (c: Call) => { data?: unknown; count?: number | null; error?: unknown } = () => ({
  data: [],
});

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
        "upsert",
        "update",
        "insert",
      ]) {
        chain[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args]);
          return chain;
        };
      }
      chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
      chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ error: null, ...answer(call) }).then(res, rej);
      return chain;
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
const call = (fn: unknown, data?: unknown) =>
  (fn as Fn)({ data, context: { supabase: client(false), userId: "me" } });

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const story = (id: string, user_id: string, min: number) => ({
  id,
  user_id,
  media_url: `https://x/${user_id}/stories/${id}.jpg`,
  media_type: "image",
  caption: null,
  created_at: ago(min),
  expires_at: ago(min - 1440),
});
const profile = (id: string) => ({
  id,
  handle: id,
  display_name: id,
  avatar_url: null,
  verified: false,
  is_premium: false,
});
const has = (c: Call, op: string, ...args: unknown[]) =>
  c.ops.some(([o, ...a]) => o === op && JSON.stringify(a) === JSON.stringify(args));

beforeEach(() => {
  calls.length = 0;
});

describe("listStories", () => {
  const ROWS = [
    story("w2", "wanjiku", 10),
    story("me2", "me", 30),
    story("w1", "wanjiku", 40),
    story("b1", "brand", 60),
    story("me1", "me", 120),
    story("o1", "otieno", 300),
  ];

  beforeEach(() => {
    answer = (c) => {
      if (c.table === "stories") return { data: ROWS };
      if (c.table === "profiles")
        return { data: ["me", "wanjiku", "brand", "otieno"].map(profile) };
      if (c.table === "follows") return { data: [{ following_id: "wanjiku" }] };
      if (c.table === "brand_identities") return { data: [{ user_id: "brand" }] };
      if (c.table === "story_views" && c.ops.some(([o]) => o === "select" && c.ops[0]![2])) {
        const id = (c.ops.find(([o, k]) => o === "eq" && k === "story_id") ?? [])[2];
        return { count: id === "me1" ? 24 : 3 };
      }
      if (c.table === "story_views") return { data: [{ story_id: "w1" }, { story_id: "o1" }] };
      return { data: [] };
    };
  });

  it("groups per person: your own first, then unseen, then seen; oldest first inside", async () => {
    const groups = (await call(chat.listStories)) as Awaited<ReturnType<typeof chat.listStories>>;
    expect(groups.map((g) => g.user.id)).toEqual(["me", "wanjiku", "brand", "otieno"]);
    expect(groups[0]!.stories.map((s) => s.id)).toEqual(["me1", "me2"]);
    expect(groups[1]!.stories.map((s) => [s.id, s.seen])).toEqual([
      ["w1", true],
      ["w2", false],
    ]);
    expect(groups[3]!.seen).toBe(true);
  });

  it("can_message: a brand or someone you follow, from two batched reads", async () => {
    const groups = (await call(chat.listStories)) as Awaited<ReturnType<typeof chat.listStories>>;
    expect(Object.fromEntries(groups.map((g) => [g.user.id, g.can_message]))).toEqual({
      me: false,
      wanjiku: true,
      brand: true,
      otieno: false,
    });
    expect(groups.find((g) => g.user.id === "brand")!.user.is_brand).toBe(true);
    const follows = calls.filter((c) => c.table === "follows");
    const brands = calls.filter((c) => c.table === "brand_identities");
    expect(follows).toHaveLength(1);
    expect(brands).toHaveLength(1);
    expect(has(follows[0]!, "eq", "follower_id", "me")).toBe(true);
    expect(has(follows[0]!, "in", "following_id", ["wanjiku", "brand", "otieno"])).toBe(true);
    expect(brands[0]!.admin).toBe(true);
    expect(has(brands[0]!, "in", "user_id", ["wanjiku", "brand", "otieno"])).toBe(true);
  });

  it("counts views of your own stories only, your own view left out", async () => {
    const groups = (await call(chat.listStories)) as Awaited<ReturnType<typeof chat.listStories>>;
    expect(groups[0]!.stories.map((s) => s.viewer_count)).toEqual([24, 3]);
    expect(groups[1]!.stories.every((s) => s.viewer_count === undefined)).toBe(true);
    const counts = calls.filter(
      (c) => c.table === "story_views" && has(c, "neq", "viewer_id", "me"),
    );
    expect(
      counts.map((c) => (c.ops.find(([o, k]) => o === "eq" && k === "story_id") ?? [])[2]),
    ).toEqual(["me2", "me1"]);
    for (const c of counts) expect(c.admin).toBe(false);
  });

  it("reads only live stories, with the caller's own client", async () => {
    await call(chat.listStories);
    const read = calls.find((c) => c.table === "stories")!;
    expect(read.admin).toBe(false);
    expect(read.ops.some(([o, k]) => o === "gt" && k === "expires_at")).toBe(true);
  });

  it("answers nothing more when nobody has a story", async () => {
    answer = () => ({ data: [] });
    expect(await call(chat.listStories)).toEqual([]);
    expect(calls.map((c) => c.table)).toEqual(["stories"]);
  });
});

describe("markStorySeen", () => {
  it("inserts with ON CONFLICT DO NOTHING (no UPDATE policy needed)", async () => {
    answer = () => ({ data: null });
    await call(chat.markStorySeen, { story_id: "00000000-0000-4000-8000-000000000001" });
    const up = calls.find((c) => c.table === "story_views")!;
    expect(up.ops[0]).toEqual([
      "upsert",
      { story_id: "00000000-0000-4000-8000-000000000001", viewer_id: "me" },
      { onConflict: "story_id,viewer_id", ignoreDuplicates: true },
    ]);
  });
});

describe("listConversations", () => {
  it("tags brand people from one batched read and keeps the filter enum", async () => {
    answer = (c) => {
      if (c.table === "conversation_participants" && has(c, "eq", "user_id", "me")) {
        return {
          data: [
            { conversation_id: "c1", last_read_at: ago(100) },
            { conversation_id: "c2", last_read_at: ago(100) },
          ],
        };
      }
      if (c.table === "conversations") {
        return {
          data: [
            { id: "c1", is_group: false, title: null, avatar_url: null, last_message_at: ago(1) },
            { id: "c2", is_group: false, title: null, avatar_url: null, last_message_at: ago(2) },
          ],
        };
      }
      if (c.table === "conversation_participants") {
        return {
          data: [
            { conversation_id: "c1", user_id: "me" },
            { conversation_id: "c1", user_id: "brand" },
            { conversation_id: "c2", user_id: "me" },
            { conversation_id: "c2", user_id: "wanjiku" },
          ],
        };
      }
      if (c.table === "profiles") return { data: ["me", "brand", "wanjiku"].map(profile) };
      if (c.table === "brand_identities") return { data: [{ user_id: "brand" }] };
      if (c.table === "messages") return { data: [] };
      return { data: [] };
    };
    const list = (await call(chat.listConversations, { filter: "all" })) as Awaited<
      ReturnType<typeof chat.listConversations>
    >;
    expect(list.map((c) => [c.id, c.peers.map((p) => [p.id, p.is_brand])])).toEqual([
      ["c1", [["brand", true]]],
      ["c2", [["wanjiku", false]]],
    ]);
    const brands = calls.filter((c) => c.table === "brand_identities");
    expect(brands).toHaveLength(1);
    expect(has(brands[0]!, "in", "user_id", ["brand", "wanjiku"])).toBe(true);
    expect(() => call(chat.listConversations, { filter: "brands" })).toThrow();
  });
});
