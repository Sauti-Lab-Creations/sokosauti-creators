// createPost (src/lib/posts.functions.ts → createPostForUser in src/lib/posts.server.ts) against an
// in-memory posts table with a primary key: a retry with the same client-made id never makes a second
// post or sends the mention notifications twice, another creator's id is an error, links are refused
// in every text field, and only real columns reach the insert.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { CreateSchema, type CreatePostInput } from "../../src/lib/posts.functions";
import { LINKS_NOT_ALLOWED, createPostForUser } from "../../src/lib/posts.server";

type Row = Record<string, unknown>;

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const AMINA = "33333333-3333-4333-8333-333333333333";
const POST_ID = "44444444-4444-4444-8444-444444444444";

/** posts (primary key id), profiles and notifications, behind the calls createPostForUser makes. */
function fakeDb(seed: { posts?: Row[]; profiles?: Row[] } = {}) {
  const tables: Record<string, Row[]> = {
    posts: [...(seed.posts ?? [])],
    profiles: [...(seed.profiles ?? [{ id: AMINA, handle: "amina" }])],
    notifications: [],
  };
  const inserts: Array<{ table: string; row: Row | Row[] }> = [];

  function from(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    let payload: Row | Row[] | null = null;
    const run = (): { data: unknown; error: unknown } => {
      if (payload) {
        inserts.push({ table, row: payload });
        const rows = Array.isArray(payload) ? payload : [payload];
        for (const r of rows) {
          if (table === "posts") {
            const row = { id: (r.id as string) ?? crypto.randomUUID(), ...r };
            if (tables.posts!.some((p) => p.id === row.id)) {
              return {
                data: null,
                error: {
                  code: "23505",
                  message: 'duplicate key value violates unique constraint "posts_pkey"',
                },
              };
            }
            tables.posts!.push(row);
            return { data: { id: row.id }, error: null };
          }
          tables[table]!.push({ ...r });
        }
        return { data: null, error: null };
      }
      return { data: tables[table]!.filter((r) => filters.every((f) => f(r))), error: null };
    };
    const b = {
      insert(row: Row | Row[]) {
        payload = row;
        return b;
      },
      select() {
        return b;
      },
      eq(col: string, v: unknown) {
        filters.push((r) => r[col] === v);
        return b;
      },
      in(col: string, vs: unknown[]) {
        filters.push((r) => vs.includes(r[col]));
        return b;
      },
      single: async () => run(),
      maybeSingle: async () => {
        const res = run();
        const rows = res.data as Row[] | null;
        return { data: Array.isArray(rows) ? (rows[0] ?? null) : res.data, error: res.error };
      },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(ok, bad),
    };
    return b;
  }

  const client = { from } as unknown as SupabaseClient;
  /** The rows sent to posts.insert, in order. */
  const postRows = () => inserts.filter((i) => i.table === "posts").map((i) => i.row as Row);
  return { client, tables, inserts, postRows };
}

function input(over: Partial<CreatePostInput> = {}): CreatePostInput {
  return CreateSchema.parse({
    type: "Reel",
    title: "Reel by Wanjiru",
    caption: "Matatu art tour with @amina",
    cover_url: `${ME}/1-abcde-cover.jpg`,
    media_url: `${ME}/1-abcde-media.mp4`,
    trailer_url: `${ME}/1-abcde-media.mp4`,
    ...over,
  });
}

afterEach(() => {
  vi.doUnmock("@/components/create/flags");
  vi.resetModules();
});

describe("createPost with a client-made id", () => {
  it("inserts the post under that id and notifies the creators it mentions", async () => {
    const db = fakeDb();
    const res = await createPostForUser(db.client, ME, input({ id: POST_ID }), {
      admin: db.client,
    });
    expect(res).toEqual({ id: POST_ID });
    expect(db.tables.posts).toHaveLength(1);
    expect(db.tables.posts![0]).toMatchObject({ id: POST_ID, creator_id: ME });
    expect(db.tables.notifications).toEqual([
      expect.objectContaining({ user_id: AMINA, actor_id: ME, type: "mention", post_id: POST_ID }),
    ]);
  });

  it("a retry after a lost response answers duplicate and notifies nobody again", async () => {
    const db = fakeDb();
    await createPostForUser(db.client, ME, input({ id: POST_ID }), { admin: db.client });
    const again = await createPostForUser(db.client, ME, input({ id: POST_ID }), {
      admin: db.client,
    });
    expect(again).toEqual({ id: POST_ID, duplicate: true });
    expect(db.tables.posts).toHaveLength(1);
    expect(db.tables.notifications).toHaveLength(1);
  });

  it("an id that is another creator's post is an error", async () => {
    const db = fakeDb({ posts: [{ id: POST_ID, creator_id: OTHER }] });
    await expect(
      createPostForUser(db.client, ME, input({ id: POST_ID }), { admin: db.client }),
    ).rejects.toMatchObject({ code: "23505" });
    expect(db.tables.notifications).toEqual([]);
  });

  it("a unique violation without an id sent is an error, not a duplicate", async () => {
    const db = fakeDb();
    const failing = {
      from: (table: string) =>
        table === "posts"
          ? {
              insert: () => ({
                select: () => ({
                  single: async () => ({ data: null, error: { code: "23505", message: "dup" } }),
                }),
              }),
            }
          : db.client.from(table),
    } as unknown as SupabaseClient;
    await expect(createPostForUser(failing, ME, input(), { admin: db.client })).rejects.toEqual({
      code: "23505",
      message: "dup",
    });
  });

  it("without an id the database makes one, as before", async () => {
    const db = fakeDb();
    const res = await createPostForUser(db.client, ME, input(), { admin: db.client });
    expect(res.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.duplicate).toBeUndefined();
    expect(db.postRows()[0]).not.toHaveProperty("id");
  });
});

describe("what reaches the insert", () => {
  /** The columns createPost wrote before migration 0025, and writes with MEDIA_SHAPE_ENABLED off. */
  const COLUMNS = [
    "caption",
    "category",
    "collab_brand",
    "cover_url",
    "creator_id",
    "id",
    "industry",
    "is_hd",
    "media_url",
    "slides",
    "title",
    "trailer_url",
    "type",
    "video_normalized",
  ];
  /** As it ships (MEDIA_SHAPE_ENABLED on since 0025 was applied, 3 Nov 2026): 0025's three too. */
  const SHIPPED = [
    "caption",
    "category",
    "collab_brand",
    "cover_url",
    "creator_id",
    "duration_ms",
    "id",
    "industry",
    "is_hd",
    "media_height",
    "media_url",
    "media_width",
    "slides",
    "title",
    "trailer_url",
    "type",
    "video_normalized",
  ];
  const SHAPE = { media_width: 1080, media_height: 1920, duration_ms: 41_500 };
  /** A post with a location (LOCATION_ENABLED is off), its shape, and two keys that are no column. */
  const withStrays = () =>
    ({
      ...input({ id: POST_ID, location: "Nairobi", ...SHAPE }),
      contest_hours: 24,
      bogus: "x",
    }) as CreatePostInput;

  it("only posts columns: an input that is not one never reaches it", async () => {
    const db = fakeDb();
    await createPostForUser(db.client, ME, withStrays(), { admin: db.client });
    expect(Object.keys(db.postRows()[0]!).sort()).toEqual(SHIPPED);
    // createPost writes the shape it is given (caption_edited_at is Edit caption's, never here).
    expect(db.postRows()[0]).toMatchObject(SHAPE);
  });

  it("only the columns before 0025 while MEDIA_SHAPE_ENABLED is off (the kill switch)", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      MEDIA_SHAPE_ENABLED: false,
    }));
    const { createPostForUser: create } = await import("../../src/lib/posts.server");
    const db = fakeDb();
    await create(db.client, ME, withStrays(), { admin: db.client });
    expect(Object.keys(db.postRows()[0]!).sort()).toEqual(COLUMNS);
  });

  it("the schema drops unknown keys and checks the id and location", () => {
    const parsed = CreateSchema.parse({ ...input(), contest_hours: 24 }) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty("contest_hours");
    expect(() => input({ id: "not-a-uuid" })).toThrow();
    expect(() => input({ location: "   " })).toThrow();
    expect(() => input({ location: "x".repeat(61) })).toThrow();
    expect(input({ location: "  Westlands, Nairobi  " }).location).toBe("Westlands, Nairobi");
    expect(input({ location: null }).location).toBeNull();
  });

  it("drops the location while LOCATION_ENABLED is off (migration 0020 not applied)", async () => {
    const db = fakeDb();
    await createPostForUser(db.client, ME, input({ location: "Nairobi" }), { admin: db.client });
    expect(db.postRows()[0]).not.toHaveProperty("location");
  });

  it("writes the scrubbed location once LOCATION_ENABLED is on", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      LOCATION_ENABLED: true,
    }));
    const { createPostForUser: create } = await import("../../src/lib/posts.server");
    const db = fakeDb();
    await create(db.client, ME, input({ location: "Kisumu" }), { admin: db.client });
    await create(db.client, ME, input({ location: null }), { admin: db.client });
    expect(db.postRows().map((r) => r.location)).toEqual(["Kisumu", null]);
  });

  it("marks photo posts normalised and keeps a video's flag", async () => {
    const db = fakeDb();
    await createPostForUser(db.client, ME, input({ type: "Photo", media_url: null }), {
      admin: db.client,
    });
    await createPostForUser(db.client, ME, input({ type: "Reel" }), { admin: db.client });
    expect(db.postRows().map((r) => r.video_normalized)).toEqual([true, false]);
  });
});

describe("links", () => {
  it.each([
    ["the caption", { caption: "see https://example.com" }],
    ["the title", { title: "www.example.com" }],
    ["the brand", { collab_brand: "example.com" }],
    ["the location", { location: "https://maps.example.com/x" }],
  ])("are refused in %s, and nothing is inserted", async (_where, over) => {
    const db = fakeDb();
    await expect(
      createPostForUser(db.client, ME, input(over as Partial<CreatePostInput>), {
        admin: db.client,
      }),
    ).rejects.toThrow(LINKS_NOT_ALLOWED);
    expect(db.inserts).toEqual([]);
  });

  it("the refusal keeps the wording the phone maps to `moderation`", () => {
    expect(LINKS_NOT_ALLOWED).toMatch(/^Links aren't allowed/);
  });
});
