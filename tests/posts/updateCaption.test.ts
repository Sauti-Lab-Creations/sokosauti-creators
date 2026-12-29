// Edit caption on the server (create-v3 3.7): updatePostCaption → updateCaptionForUser in
// src/lib/posts.server.ts. The owner check, the link refusal, the scrub, the title made again by
// deriveTitle (and a hand-typed title kept), only new mentions told, caption_edited_at only while
// MEDIA_SHAPE_ENABLED, the suspended account, and 0021's booked_post_locked mapped to its code.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { titleFollowsCaption } from "../../src/lib/create/postFields";
import { sanitizeText } from "../../src/lib/moderation";
import { LINKS_NOT_ALLOWED, updateCaptionForUser } from "../../src/lib/posts.server";
import { captionEditCode } from "../../src/lib/posts.shared";

type Row = Record<string, unknown>;

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const AMINA = "33333333-3333-4333-8333-333333333333";
const BARAKA = "55555555-5555-4555-8555-555555555555";
const POST = "44444444-4444-4444-8444-444444444444";

/** posts, profiles and notifications behind both clients; `updateError` stands for the database. */
function fakeDb(
  post: Row | null,
  opts: { updateError?: { code: string; message: string }; updateHidden?: boolean } = {},
) {
  const tables: Record<string, Row[]> = {
    posts: post ? [{ ...post }] : [],
    profiles: [
      { id: ME, handle: "wanjiru", display_name: "Wanjiru Mwangi" },
      { id: AMINA, handle: "amina", display_name: "Amina" },
      { id: BARAKA, handle: "baraka", display_name: "Baraka" },
    ],
    notifications: [],
  };
  const updates: Row[] = [];
  const client = (who: "user" | "admin") => ({
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let insert: Row[] | null = null;
      let update: Row | null = null;
      const run = () => {
        if (insert) {
          tables[table]!.push(...insert);
          return { data: null, error: null };
        }
        if (update) {
          if (who !== "user")
            throw new Error("captions are written with the creator's own session");
          updates.push(update);
          if (opts.updateError) return { data: null, error: opts.updateError };
          const rows = tables[table]!.filter((r) => filters.every((f) => f(r)));
          if (opts.updateHidden || rows.length === 0) return { data: null, error: null };
          for (const r of rows) Object.assign(r, update);
          return { data: { id: rows[0]!.id }, error: null };
        }
        // Copies, as PostgREST answers: a later update never changes what was read.
        return {
          data: tables[table]!.filter((r) => filters.every((f) => f(r))).map((r) => ({ ...r })),
          error: null,
        };
      };
      const b: Record<string, unknown> = {
        insert(r: Row | Row[]) {
          insert = Array.isArray(r) ? r : [r];
          return b;
        },
        update(r: Row) {
          update = r;
          return b;
        },
        select: () => b,
        eq(c: string, v: unknown) {
          filters.push((r) => r[c] === v);
          return b;
        },
        in(c: string, vs: unknown[]) {
          filters.push((r) => vs.includes(r[c]));
          return b;
        },
        maybeSingle: async () => {
          const res = run();
          const rows = res.data as Row[] | Row | null;
          return { data: Array.isArray(rows) ? (rows[0] ?? null) : rows, error: res.error };
        },
        then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      return b;
    },
  });
  return {
    supabase: client("user") as unknown as SupabaseClient,
    admin: client("admin") as unknown as SupabaseClient,
    tables,
    updates,
  };
}

const notSuspended = async () => new Set<string>();

const reel = (over: Row = {}): Row => ({
  id: POST,
  creator_id: ME,
  type: "Reel",
  caption: "Matatu art tour with @amina\nSecond line",
  title: "Matatu art tour with @amina",
  ...over,
});

function edit(db: ReturnType<typeof fakeDb>, caption: string, extra = {}) {
  return updateCaptionForUser(
    db.supabase,
    ME,
    { post_id: POST, caption },
    { admin: db.admin, suspended: notSuspended, ...extra },
  );
}

afterEach(() => {
  vi.doUnmock("@/components/create/flags");
  vi.resetModules();
});

describe("updatePostCaption", () => {
  it("writes the new caption and the title made from its first line, with the creator's session", async () => {
    const db = fakeDb(reel());
    const at = new Date("2026-11-03T09:30:00Z");
    const res = await edit(db, "Kariakoo colours\nshot on a Sunday", { now: () => at });
    expect(res).toEqual({
      ok: true,
      caption: "Kariakoo colours\nshot on a Sunday",
      title: "Kariakoo colours",
      caption_edited_at: at.toISOString(),
    });
    expect(db.tables.posts![0]).toMatchObject({
      caption: "Kariakoo colours\nshot on a Sunday",
      title: "Kariakoo colours",
      caption_edited_at: at.toISOString(),
    });
    // caption_edited_at is 0025's: stamped as it ships (MEDIA_SHAPE_ENABLED on since 3 Nov 2026).
    expect(db.updates).toEqual([
      {
        caption: "Kariakoo colours\nshot on a Sunday",
        title: "Kariakoo colours",
        caption_edited_at: at.toISOString(),
      },
    ]);
  });

  it("writes no caption_edited_at while MEDIA_SHAPE_ENABLED is off (the kill switch)", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      MEDIA_SHAPE_ENABLED: false,
    }));
    const { updateCaptionForUser: update } = await import("../../src/lib/posts.server");
    const db = fakeDb(reel());
    const res = await update(
      db.supabase,
      ME,
      { post_id: POST, caption: "Kariakoo colours\nshot on a Sunday" },
      { admin: db.admin, suspended: notSuspended, now: () => new Date("2026-11-03T09:30:00Z") },
    );
    expect(res).toEqual({
      ok: true,
      caption: "Kariakoo colours\nshot on a Sunday",
      title: "Kariakoo colours",
      caption_edited_at: null,
    });
    expect(db.tables.posts![0]).not.toHaveProperty("caption_edited_at");
    expect(db.updates).toEqual([
      { caption: "Kariakoo colours\nshot on a Sunday", title: "Kariakoo colours" },
    ]);
  });

  it("an empty caption is allowed; the title falls back to '{Type} by {name}'", async () => {
    // In today's word: a stored Reel is a Home video (src/lib/vocabulary.ts).
    const db = fakeDb(reel());
    const res = await edit(db, "");
    expect(res).toMatchObject({ caption: "", title: "Video by Wanjiru Mwangi" });
  });

  it("keeps a title typed by hand in the old create sheet", async () => {
    const db = fakeDb(reel({ title: "My Lamu trip", caption: "Sunset at the jetty" }));
    const res = await edit(db, "Sunset at the jetty, take two");
    expect(res.title).toBe("My Lamu trip");
  });

  it("an automatic title follows the caption once it has words", async () => {
    const db = fakeDb(reel({ title: "Reel by Wanjiru", caption: "" }));
    expect((await edit(db, "Now with words")).title).toBe("Now with words");
    const write = fakeDb(reel({ type: "Write", title: "Post on SokoSauti", caption: "" }));
    expect((await edit(write, "Words at last")).title).toBe("Words at last");
    const back = fakeDb(reel({ type: "Write", title: "Words at last", caption: "Words at last" }));
    expect((await edit(back, "")).title).toBe("Post by Wanjiru Mwangi");
  });

  it("scrubs the caption and the title like createPost", async () => {
    const dirty = "porn shoot recap";
    const db = fakeDb(reel());
    const res = await edit(db, dirty);
    expect(res.caption).toBe(sanitizeText(dirty));
    expect(res.title).toBe(sanitizeText(dirty));
    expect(res.caption).not.toBe(dirty);
  });

  it("refuses a link, writing nothing", async () => {
    const db = fakeDb(reel());
    await expect(edit(db, "shop at https://example.com")).rejects.toThrow(LINKS_NOT_ALLOWED);
    await expect(edit(db, "find us on example.com")).rejects.toThrow(LINKS_NOT_ALLOWED);
    expect(db.updates).toEqual([]);
    expect(captionEditCode(new Error(LINKS_NOT_ALLOWED))).toBe("links");
  });

  it("is the owner's only: someone else's post is not_authorized, a missing one gone", async () => {
    const theirs = fakeDb(reel({ creator_id: OTHER }));
    await expect(edit(theirs, "mine now")).rejects.toThrow("not_authorized");
    expect(theirs.updates).toEqual([]);
    const missing = fakeDb(null);
    await expect(edit(missing, "hello")).rejects.toThrow("gone");
  });

  it("refuses a suspended account (0018's trigger guards only inserts), and fails closed when it can't tell", async () => {
    const db = fakeDb(reel());
    await expect(edit(db, "hello", { suspended: async () => new Set([ME]) })).rejects.toThrow(
      "account_suspended",
    );
    await expect(
      edit(db, "hello", {
        suspended: async () => {
          throw new Error("lookup failed");
        },
      }),
    ).rejects.toThrow("lookup failed");
    expect(db.updates).toEqual([]);
  });

  it("maps 0021's booked_post_locked (a paid partnership whose booking is open or paid)", async () => {
    const db = fakeDb(reel(), {
      updateError: { code: "42501", message: "booked_post_locked" },
    });
    const e = await edit(db, "new words").catch((x: unknown) => x);
    expect(captionEditCode(e)).toBe("booked_post_locked");
  });

  it("a post RLS hides from the update (deleted meanwhile) is gone", async () => {
    const db = fakeDb(reel(), { updateHidden: true });
    await expect(edit(db, "new words")).rejects.toThrow("gone");
  });

  it("tells only the creators the old caption didn't mention", async () => {
    const db = fakeDb(reel());
    await edit(db, "Matatu art tour with @amina and @baraka and @wanjiru");
    expect(db.tables.notifications).toEqual([
      expect.objectContaining({ user_id: BARAKA, actor_id: ME, type: "mention", post_id: POST }),
    ]);
  });

  it("never tells a creator twice about the same post: an @handle removed and added back", async () => {
    const db = fakeDb(reel({ caption: "Plain words", title: "Plain words" }));
    for (let i = 0; i < 3; i++) {
      await edit(db, "Plain words @baraka");
      await edit(db, "Plain words");
    }
    expect(db.tables.notifications).toEqual([
      expect.objectContaining({ user_id: BARAKA, actor_id: ME, type: "mention", post_id: POST }),
    ]);
    // A creator told about this post when it was made isn't told again by an edit either.
    const made = fakeDb(reel({ caption: "Plain words", title: "Plain words" }));
    made.tables.notifications!.push({
      user_id: AMINA,
      actor_id: ME,
      type: "mention",
      post_id: POST,
      body: "first",
    });
    await edit(made, "Plain words @amina @baraka");
    expect(made.tables.notifications!.map((n) => n.user_id)).toEqual([AMINA, BARAKA]);
  });

  it("tells nobody when it can't check who was told already", async () => {
    const db = fakeDb(reel({ caption: "Plain words", title: "Plain words" }));
    const admin = db.admin as unknown as { from(t: string): Record<string, unknown> };
    const from = admin.from.bind(admin);
    admin.from = (t: string) => {
      const b = from(t);
      if (t !== "notifications") return b;
      return {
        ...b,
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({ in: async () => ({ data: null, error: { message: "down" } }) }),
            }),
          }),
        }),
      };
    };
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await edit(db, "Plain words @baraka");
    quiet.mockRestore();
    expect(res.caption).toBe("Plain words @baraka");
    expect(db.tables.notifications).toEqual([]);
  });

  it("an unchanged caption writes nothing and tells nobody", async () => {
    const db = fakeDb(reel());
    const res = await edit(db, "Matatu art tour with @amina\nSecond line");
    expect(res.title).toBe("Matatu art tour with @amina");
    expect(db.updates).toEqual([]);
    expect(db.tables.notifications).toEqual([]);
  });

  it("stamps caption_edited_at once MEDIA_SHAPE_ENABLED is on (migration 0025)", async () => {
    vi.resetModules();
    vi.doMock("@/components/create/flags", async (importOriginal) => ({
      ...(await importOriginal<object>()),
      MEDIA_SHAPE_ENABLED: true,
    }));
    const { updateCaptionForUser: update } = await import("../../src/lib/posts.server");
    const db = fakeDb(reel());
    const at = new Date("2026-11-03T09:30:00Z");
    const res = await update(
      db.supabase,
      ME,
      { post_id: POST, caption: "Edited words" },
      { admin: db.admin, suspended: notSuspended, now: () => at },
    );
    expect(res.caption_edited_at).toBe(at.toISOString());
    expect(db.updates[0]).toEqual({
      caption: "Edited words",
      title: "Edited words",
      caption_edited_at: at.toISOString(),
    });
  });
});

describe("captionEditCode", () => {
  it.each([
    ["links", "links"],
    ["Links aren't allowed in captions. Please remove URLs and try again.", "links"],
    ["account_suspended", "account_suspended"],
    ["booked_post_locked", "booked_post_locked"],
    ["not_authorized", "not_authorized"],
    ["gone", "gone"],
    ["fetch failed", "failed"],
    ["", "failed"],
  ])("%j → %s", (message, code) => {
    expect(captionEditCode(new Error(message))).toBe(code);
  });
});

describe("titleFollowsCaption", () => {
  it("a title made from the caption's first line, before or after the scrub", () => {
    expect(titleFollowsCaption("Sunset run", "Sunset run\nmore", "Reel")).toBe(true);
    expect(titleFollowsCaption("Hand typed", "Sunset run", "Reel")).toBe(false);
    expect(titleFollowsCaption("a".repeat(140), "a".repeat(200), "Photo")).toBe(true);
  });

  it("an automatic title when the caption had no line, by any name", () => {
    // A stored Reel (a Home video): today's word, or the word before the 1 Nov 2026 swap.
    expect(titleFollowsCaption("Video by Amina Wanjiru", "", "Reel")).toBe(true);
    expect(titleFollowsCaption("Reel by Amina Wanjiru", "", "Reel")).toBe(true);
    expect(titleFollowsCaption("Video on SokoSauti", "", "Reel")).toBe(true);
    // A stored Video (a reel): likewise.
    expect(titleFollowsCaption("Reel by Amina", "", "Video")).toBe(true);
    expect(titleFollowsCaption("Video on SokoSauti", "", "Video")).toBe(true);
    expect(titleFollowsCaption("Photo on SokoSauti", "  \n ", "Photo")).toBe(true);
    expect(titleFollowsCaption("Reel by ", "", "Reel")).toBe(false);
    expect(titleFollowsCaption("Photo by Amina", "", "Reel")).toBe(false);
    expect(titleFollowsCaption("Video by Amina", "", "Photo")).toBe(false);
    expect(titleFollowsCaption("Holiday", "", "Reel")).toBe(false);
  });
});
