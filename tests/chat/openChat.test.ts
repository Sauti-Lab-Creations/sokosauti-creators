import { beforeEach, describe, expect, it, vi } from "vitest";

// Security week 1 (audit C-1, C-2): since migration 0027 no browser creates a chat, adds a member or
// inserts a message. startDirectConversation is the only way a chat starts: it runs the rule the app
// shows (a brand, or someone you follow; never yourself, a suspended or disabled account) and writes
// with the service role. sendMessage checks membership with the caller's own client, moderates, and
// inserts with the service role. A fake Supabase records which client made each call.

type Call = { table: string; admin: boolean; ops: Array<[string, ...unknown[]]> };
type Answer = { data?: unknown; error?: unknown };
const calls: Call[] = [];
let answer: (c: Call) => Answer | undefined = () => undefined;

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
        "order",
        "limit",
        "insert",
        "update",
        "delete",
        "upsert",
      ]) {
        chain[op] = (...args: unknown[]) => {
          call.ops.push([op, ...args]);
          return chain;
        };
      }
      const settle = () => Promise.resolve({ data: null, error: null, ...(answer(call) ?? {}) });
      chain.maybeSingle = settle;
      chain.single = settle;
      chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null, ...(answer(call) ?? {}) }).then(res, rej);
      return chain;
    },
  };
}
const admin = client(true);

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
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
vi.mock("@/lib/sokosauti-sync.server", () => ({
  signedSokoSautiPost: vi.fn(async () => new Response(null, { status: 200 })),
}));

const chat = await import("../../src/lib/chat.functions");
const { openDirectConversation, mayMessage, OPEN_CHAT_WORDS } =
  await import("../../src/lib/chat/openDirect.server");

const ME = "11111111-1111-4111-8111-111111111111";
const CREATOR = "22222222-2222-4222-8222-222222222222";
const BRAND = "33333333-3333-4333-8333-333333333333";
const CONV = "44444444-4444-4444-8444-444444444444";
const NEW_CONV = "55555555-5555-4555-8555-555555555555";

type World = {
  follows?: boolean;
  brands?: string[];
  suspended?: string[];
  peer?: { id: string; disabled?: boolean } | null;
  existing?: boolean;
  insertConvError?: boolean;
  insertMembersError?: boolean;
  suspensionReadError?: boolean;
  /** Another opening of the same pair won the race (attack review ATK-C3): 0027 refuses our members. */
  lostRace?: boolean;
};
const has = (c: Call, op: string) => c.ops.some(([o]) => o === op);
const eqOf = (c: Call, col: string) => c.ops.find(([o, k]) => o === "eq" && k === col)?.[2];

function world(w: World) {
  let raceLost = false;
  answer = (c) => {
    if (c.table === "profiles")
      return { data: w.peer === undefined ? { id: eqOf(c, "id"), disabled: false } : w.peer };
    if (c.table === "account_suspensions") {
      if (w.suspensionReadError) return { error: { message: "down" } };
      const ids = (c.ops.find(([o]) => o === "in")?.[2] ?? []) as string[];
      return {
        data: ids.filter((id) => (w.suspended ?? []).includes(id)).map((user_id) => ({ user_id })),
      };
    }
    if (c.table === "brand_identities") {
      const id = eqOf(c, "user_id") as string;
      return { data: (w.brands ?? []).includes(id) ? { user_id: id } : null };
    }
    if (c.table === "follows") return { data: w.follows ? { follower_id: ME } : null };
    if (c.table === "conversation_participants" && has(c, "insert")) {
      if (w.lostRace) {
        raceLost = true;
        return {
          error: { code: "23505", message: "these two accounts already have a direct chat" },
        };
      }
      return w.insertMembersError ? { error: { message: "members" } } : {};
    }
    const existing = w.existing || raceLost;
    if (c.table === "conversation_participants" && has(c, "in"))
      return {
        data: existing
          ? [{ conversation_id: CONV, conversation: { id: CONV, is_group: false } }]
          : [],
      };
    if (c.table === "conversation_participants")
      return { data: existing ? [{ conversation_id: CONV }] : [] };
    if (c.table === "conversations" && has(c, "insert"))
      return w.insertConvError ? { error: { message: "insert" } } : { data: { id: NEW_CONV } };
    return undefined;
  };
}

async function refusal(p: Promise<unknown>): Promise<{ message: string; code?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { message: string; code?: string };
  }
  throw new Error("expected a refusal");
}

const inserts = () => calls.filter((c) => has(c, "insert"));

beforeEach(() => {
  calls.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  world({});
});

describe("who may open a chat (the follow rule)", () => {
  it("anyone may message a brand", async () => {
    world({ brands: [BRAND] });
    expect(await mayMessage(admin as never, ME, BRAND)).toBe(true);
    expect(await openDirectConversation(admin as never, ME, BRAND)).toBe(NEW_CONV);
  });

  it("a creator only by someone who follows them", async () => {
    world({ follows: true });
    expect(await openDirectConversation(admin as never, ME, CREATOR)).toBe(NEW_CONV);
    world({ follows: false });
    const e = await refusal(openDirectConversation(admin as never, ME, CREATOR));
    expect(e).toMatchObject({ message: OPEN_CHAT_WORDS.follow, code: "forbidden" });
  });

  it("refuses without writing anything: no follow, yourself, a disabled or missing account", async () => {
    world({ follows: false });
    await refusal(openDirectConversation(admin as never, ME, CREATOR));
    expect((await refusal(openDirectConversation(admin as never, ME, ME))).code).toBe("refused");
    world({ follows: true, peer: { id: CREATOR, disabled: true } });
    expect((await refusal(openDirectConversation(admin as never, ME, CREATOR))).message).toBe(
      OPEN_CHAT_WORDS.unavailable,
    );
    world({ follows: true, peer: null });
    expect((await refusal(openDirectConversation(admin as never, ME, CREATOR))).message).toBe(
      OPEN_CHAT_WORDS.unavailable,
    );
    expect(inserts()).toEqual([]);
  });

  it("a suspended peer reads like an account that can't be messaged; a suspended caller is told", async () => {
    world({ follows: true, suspended: [CREATOR] });
    const peer = await refusal(openDirectConversation(admin as never, ME, CREATOR));
    expect(peer).toMatchObject({ message: OPEN_CHAT_WORDS.unavailable, code: "forbidden" });
    world({ follows: true, suspended: [ME] });
    expect((await refusal(openDirectConversation(admin as never, ME, CREATOR))).code).toBe(
      "suspended",
    );
    world({ follows: true, suspensionReadError: true });
    expect((await refusal(openDirectConversation(admin as never, ME, CREATOR))).code).toBe(
      "unavailable",
    );
    expect(inserts()).toEqual([]);
  });

  it("reuses the pair's direct chat", async () => {
    world({ follows: true, existing: true });
    expect(await openDirectConversation(admin as never, ME, CREATOR)).toBe(CONV);
    expect(inserts()).toEqual([]);
  });

  it("writes the chat and both members with the service role, the creator being the caller", async () => {
    world({ follows: true });
    await openDirectConversation(admin as never, ME, CREATOR);
    const [conv, members] = inserts();
    expect(conv.table).toBe("conversations");
    expect(conv.ops.find(([o]) => o === "insert")?.[1]).toEqual({
      is_group: false,
      created_by: ME,
    });
    expect(members.table).toBe("conversation_participants");
    expect(members.ops.find(([o]) => o === "insert")?.[1]).toEqual([
      { conversation_id: NEW_CONV, user_id: ME },
      { conversation_id: NEW_CONV, user_id: CREATOR },
    ]);
    expect(calls.every((c) => c.admin)).toBe(true);
  });

  it("a chat whose members couldn't be written is deleted again; the person reads a plain sentence", async () => {
    world({ follows: true, insertMembersError: true });
    const e = await refusal(openDirectConversation(admin as never, ME, CREATOR));
    expect(e).toMatchObject({ message: OPEN_CHAT_WORDS.failed, code: "unavailable" });
    const undo = calls.find((c) => c.table === "conversations" && has(c, "delete"));
    expect(undo && eqOf(undo, "id")).toBe(NEW_CONV);
    world({ follows: true, insertConvError: true });
    expect((await refusal(openDirectConversation(admin as never, ME, CREATOR))).message).toBe(
      OPEN_CHAT_WORDS.failed,
    );
  });

  it("two openings at once make one chat: the loser's half-made chat goes and it answers the winner's (ATK-C3)", async () => {
    // 0027's one_direct_chat_per_pair refuses the second pair of members (23505) once the first commits.
    world({ follows: true, lostRace: true });
    expect(await openDirectConversation(admin as never, ME, CREATOR)).toBe(CONV);
    const undo = calls.find((c) => c.table === "conversations" && has(c, "delete"));
    expect(undo && eqOf(undo, "id")).toBe(NEW_CONV);
    expect(calls.every((c) => c.admin)).toBe(true);
  });
});

describe("startDirectConversation (the server function the profile and the story viewer call)", () => {
  it("never writes with the caller's own client", async () => {
    world({ follows: true });
    const userClient = client(false);
    const out = await (chat.startDirectConversation as unknown as (a: unknown) => Promise<unknown>)(
      {
        data: { peer_id: CREATOR },
        context: { supabase: userClient, userId: ME },
      },
    );
    expect(out).toEqual({ conversation_id: NEW_CONV });
    expect(calls.filter((c) => !c.admin)).toEqual([]);
  });

  it("refuses a peer the caller doesn't follow with the profile's words", async () => {
    world({ follows: false });
    const e = await refusal(
      (chat.startDirectConversation as unknown as (a: unknown) => Promise<unknown>)({
        data: { peer_id: CREATOR },
        context: { supabase: client(false), userId: ME },
      }),
    );
    expect(e.message).toBe("Follow this creator to message them");
  });
});

describe("sendMessage: members only, through the filter, written by the server", () => {
  const send = (body: string, member = true) => {
    answer = (c) => {
      if (c.table === "conversation_participants" && !c.admin)
        return { data: member ? { user_id: ME } : null };
      if (c.table === "messages" && has(c, "insert"))
        return {
          data: { id: "m1", sender_id: ME, body: "hello", created_at: "2026-11-03T10:00:00Z" },
        };
      if (c.table === "conversation_participants")
        return { data: [{ user_id: ME }, { user_id: CREATOR }] };
      if (c.table === "brand_identities") return { data: [] };
      return undefined;
    };
    return (chat.sendMessage as unknown as (a: unknown) => Promise<{ id: string }>)({
      data: { conversation_id: CONV, body },
      context: { supabase: client(false), userId: ME },
    });
  };

  it("a member's message is inserted and the chat moved up with the service role", async () => {
    const row = await send("hello");
    expect(row.id).toBe("m1");
    const insert = calls.find((c) => c.table === "messages" && has(c, "insert"))!;
    expect(insert.admin).toBe(true);
    expect(insert.ops.find(([o]) => o === "insert")?.[1]).toEqual({
      conversation_id: CONV,
      sender_id: ME,
      body: "hello",
    });
    const bump = calls.find((c) => c.table === "conversations" && has(c, "update"))!;
    expect(bump.admin).toBe(true);
    expect(calls.filter((c) => !c.admin).map((c) => c.table)).toEqual([
      "conversation_participants",
    ]);
  });

  it("a non-member is told the chat isn't there and nothing is written", async () => {
    const e = await refusal(send("hello", false));
    expect(e).toMatchObject({ message: "Conversation not found", code: "not_found" });
    expect(calls.filter((c) => has(c, "insert") || has(c, "update"))).toEqual([]);
  });

  it("the filter runs before anything is read or written", async () => {
    const e = await refusal(send("pay me off the app: see www.example.com"));
    expect(e.code).toBe("invalid");
    expect(calls).toEqual([]);
  });
});
