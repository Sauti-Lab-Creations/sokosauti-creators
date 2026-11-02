// A post's stored shape (create-v3 v3b, migration 0025, MEDIA_SHAPE_ENABLED): what the phone sends
// (postedShape, newPostInput), what createPost checks and writes (the plain and the booked path), and
// what the reads name. With the flag off, nothing about the four columns reaches the database.
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import type { CheckedBooking } from "../../src/lib/booked-posts.server";
import { newPostInput, postedShape } from "../../src/lib/create/postFields";
import {
  CreateSchema,
  MEDIA_SHAPE_COLUMNS,
  feedPostColumns,
  mediaShapeOf,
  type CreatePostInput,
} from "../../src/lib/posts.functions";
import {
  SHAPE_DOES_NOT_FIT,
  createPostForUser,
  shapeColumns,
  shapeFits,
} from "../../src/lib/posts.server";
import { classifyError } from "../../src/lib/upload/errors";
import { draft, photo, video } from "../create/fixtures";

type Row = Record<string, unknown>;

const ME = "11111111-1111-4111-8111-111111111111";
const POST_ID = "44444444-4444-4444-8444-444444444444";
const BOOKING = "66666666-7777-4888-8999-000000000000";

/** The creator's client and the service role: inserts, updates and create_booked_post. */
function fakes() {
  const inserts: Row[] = [];
  const updates: Array<{ table: string; row: Row; where: Row }> = [];
  const rpcs: Array<{ fn: string; args: Row }> = [];
  const chain = (table: string) => {
    let insert: Row | null = null;
    let update: Row | null = null;
    const where: Row = {};
    const run = () => {
      if (insert) {
        inserts.push(insert);
        return { data: { id: insert.id ?? "new" }, error: null };
      }
      if (update) {
        updates.push({ table, row: update, where });
        return { data: null, error: null };
      }
      return { data: table === "profiles" ? [] : null, error: null };
    };
    const b: Record<string, unknown> = {
      insert: (r: Row) => {
        insert = r;
        return b;
      },
      update: (r: Row) => {
        update = r;
        return b;
      },
      select: () => b,
      eq: (c: string, v: unknown) => {
        where[c] = v;
        return b;
      },
      in: () => b,
      single: async () => run(),
      maybeSingle: async () => run(),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
    };
    return b;
  };
  const supabase = { from: chain } as unknown as SupabaseClient;
  const admin = {
    from: chain,
    rpc: async (fn: string, args: Row) => {
      rpcs.push({ fn, args });
      return { data: { post_id: POST_ID, duplicate: false }, error: null };
    },
  } as unknown as SupabaseClient;
  return { supabase, admin, inserts, updates, rpcs };
}

function input(over: Partial<Row> = {}): CreatePostInput {
  return CreateSchema.parse({
    id: POST_ID,
    type: "Reel",
    title: "Kitenge reel",
    caption: "For the shop",
    cover_url: `${ME}/1-abcde-cover.jpg`,
    media_url: `${ME}/1-abcde-media.mp4`,
    trailer_url: `${ME}/1-abcde-media.mp4`,
    ...over,
  });
}

const photoInput = (w: number, h: number, cover = `${ME}/1-abcde-cover.jpg`) =>
  input({
    type: "Photo",
    media_url: null,
    trailer_url: null,
    cover_url: cover,
    media_width: w,
    media_height: h,
  });

/** posts.server and posts.functions with MEDIA_SHAPE_ENABLED on. */
async function withShapeOn() {
  vi.resetModules();
  vi.doMock("@/components/create/flags", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    MEDIA_SHAPE_ENABLED: true,
  }));
  return {
    server: await import("../../src/lib/posts.server"),
    functions: await import("../../src/lib/posts.functions"),
    fields: await import("../../src/lib/create/postFields"),
  };
}

afterEach(() => {
  vi.doUnmock("@/components/create/flags");
  vi.resetModules();
});

describe("CreateSchema's shape fields", () => {
  it("takes a width and height together, and a length, all optional", () => {
    expect(input()).not.toHaveProperty("media_width");
    expect(input({ media_width: 1080, media_height: 1920, duration_ms: 41_500 })).toMatchObject({
      media_width: 1080,
      media_height: 1920,
      duration_ms: 41_500,
    });
    expect(
      input({ media_width: null, media_height: null, duration_ms: null }).media_width,
    ).toBeNull();
  });

  it("refuses one of the pair alone, and values 0025's CHECKs would refuse", () => {
    expect(() => input({ media_width: 1080 })).toThrow("sent together");
    expect(() => input({ media_height: 1350 })).toThrow("sent together");
    expect(() => input({ media_width: 0, media_height: 10 })).toThrow();
    expect(() => input({ media_width: 16385, media_height: 10 })).toThrow();
    expect(() => input({ media_width: 1080.5, media_height: 1350 })).toThrow();
    expect(() => input({ duration_ms: -1 })).toThrow();
    expect(() => input({ duration_ms: 21_600_001 })).toThrow();
    expect(input({ media_width: 16384, media_height: 1, duration_ms: 21_600_000 })).toBeTruthy();
  });
});

describe("the shape check (create-v3 7)", () => {
  it("takes a photo at any shape a camera or a crop makes (1:20 to 20:1, a sanity bound)", () => {
    // Since 1 Nov 2026 a photo nobody cropped posts whole at its own shape; Home's card trims it.
    expect(shapeFits(photoInput(1152, 1440))).toBe(true); // 4:5
    expect(shapeFits(photoInput(1440, 754))).toBe(true); // 1.91 rounded
    expect(shapeFits(photoInput(1440, 1440))).toBe(true);
    expect(shapeFits(photoInput(1080, 1920))).toBe(true); // 9:16
    expect(shapeFits(photoInput(665, 1440))).toBe(true); // 9:19.5
    expect(shapeFits(photoInput(1440, 480))).toBe(true); // 3:1, a panorama
    expect(shapeFits(photoInput(72, 1440))).toBe(true); // 1:20
    expect(shapeFits(photoInput(1440, 72))).toBe(true); // 20:1
    expect(shapeFits(photoInput(70, 1440))).toBe(false); // narrower than 1:20
    expect(shapeFits(photoInput(1440, 70))).toBe(false); // wider than 20:1
  });

  it("lets a GIF keep its own shape", () => {
    expect(shapeFits(photoInput(900, 300, `${ME}/1-abcde-cover.gif`))).toBe(true);
  });

  it("takes any length and shape for both video kinds (the 90-second Reel is gone)", () => {
    expect(shapeFits(input({ duration_ms: 90_500 }))).toBe(true);
    expect(shapeFits(input({ duration_ms: 3_600_000 }))).toBe(true);
    expect(
      shapeFits(
        input({ type: "Video", duration_ms: 3_600_000, media_width: 1920, media_height: 1080 }),
      ),
    ).toBe(true);
    expect(shapeFits(input({ media_width: 1080, media_height: 1920 }))).toBe(true);
  });

  it("checks nothing an older client didn't send", () => {
    expect(shapeFits(input({ type: "Photo", media_url: null, trailer_url: null }))).toBe(true);
  });

  it("stores a length only for a Reel or a Video, and a size only as a pair", () => {
    expect(shapeColumns(photoInput(1152, 1440))).toEqual({
      media_width: 1152,
      media_height: 1440,
      duration_ms: null,
    });
    expect(shapeColumns({ ...photoInput(1152, 1440), duration_ms: 5000 }).duration_ms).toBeNull();
    expect(shapeColumns(input({ duration_ms: 41_500 }))).toEqual({
      media_width: null,
      media_height: null,
      duration_ms: 41_500,
    });
  });

  it("the refusal is a bad file on the phone, never retried", () => {
    expect(classifyError(new Error(SHAPE_DOES_NOT_FIT), true)).toBe("bad_file");
  });
});

describe("createPost with MEDIA_SHAPE_ENABLED off (ships off until 0025 is applied)", () => {
  it("drops the shape before the insert and checks nothing", async () => {
    const f = fakes();
    await createPostForUser(f.supabase, ME, photoInput(1440, 480), { admin: f.admin });
    await createPostForUser(f.supabase, ME, input({ duration_ms: 200_000 }), { admin: f.admin });
    for (const row of f.inserts) {
      expect(row).not.toHaveProperty("media_width");
      expect(row).not.toHaveProperty("media_height");
      expect(row).not.toHaveProperty("duration_ms");
      expect(row).not.toHaveProperty("caption_edited_at");
    }
    expect(f.inserts).toHaveLength(2);
  });

  it("the reads name none of 0025's columns", () => {
    expect(feedPostColumns()).not.toMatch(/media_width|duration_ms|caption_edited_at/);
    expect(feedPostColumns({ watchStats: true })).not.toMatch(/media_width/);
    expect(mediaShapeOf({ media_width: 1, media_height: 2, duration_ms: 3 })).toEqual({});
  });

  it("the phone sends none of it", () => {
    const d = draft({ kind: "Reel", media: [video({ duration: 41.5 })] });
    const sent = newPostInput(
      d,
      { cover: "u/c.jpg", media: "u/v.mp4", slides: [] },
      "Amina",
      postedShape(d, { width: 1080, height: 1920 }),
    );
    expect(sent).not.toHaveProperty("media_width");
    expect(sent).not.toHaveProperty("duration_ms");
  });
});

describe("createPost with MEDIA_SHAPE_ENABLED on", () => {
  it("writes the posted size and length in the explicit row", async () => {
    const { server, functions } = await withShapeOn();
    const f = fakes();
    const reel = functions.CreateSchema.parse({
      ...input(),
      media_width: 1080,
      media_height: 1920,
      duration_ms: 41_500,
    });
    await server.createPostForUser(f.supabase, ME, reel, { admin: f.admin });
    expect(f.inserts[0]).toMatchObject({
      media_width: 1080,
      media_height: 1920,
      duration_ms: 41_500,
    });
    expect(f.inserts[0]).not.toHaveProperty("caption_edited_at");
  });

  it("an older client's post goes in with the columns NULL", async () => {
    const { server } = await withShapeOn();
    const f = fakes();
    await server.createPostForUser(f.supabase, ME, input(), { admin: f.admin });
    expect(f.inserts[0]).toMatchObject({
      media_width: null,
      media_height: null,
      duration_ms: null,
    });
  });

  it("refuses only a photo past the sanity bound, inserting nothing; a long video goes in", async () => {
    const { server } = await withShapeOn();
    const f = fakes();
    await expect(
      server.createPostForUser(f.supabase, ME, photoInput(1440, 60), { admin: f.admin }),
    ).rejects.toThrow(SHAPE_DOES_NOT_FIT);
    expect(f.inserts).toEqual([]);
    await server.createPostForUser(f.supabase, ME, photoInput(1080, 1920), { admin: f.admin });
    await server.createPostForUser(f.supabase, ME, input({ duration_ms: 95_000 }), {
      admin: f.admin,
    });
    expect(f.inserts.map((r) => [r.media_height, r.duration_ms])).toEqual([
      [1920, null],
      [null, 95_000],
    ]);
  });

  it("sets a booked post's shape after create_booked_post, with the service role", async () => {
    const { server } = await withShapeOn();
    const f = fakes();
    const booking: CheckedBooking = {
      bookingId: BOOKING,
      campaignCode: "SS-66666666",
      endsAt: null,
      brand: {
        user_id: "brand-1",
        username: "kilimofresh",
        business_name: "Kilimo",
        logo_url: null,
      },
      slotsLeft: 1,
    };
    await server.createPostForUser(
      f.supabase,
      ME,
      input({
        booking_id: BOOKING,
        content_type: "reel",
        media_width: 1080,
        media_height: 1920,
        duration_ms: 41_500,
      }),
      { admin: f.admin, bookingFor: async () => booking },
    );
    expect(f.rpcs.map((r) => r.fn)).toEqual(["create_booked_post"]);
    expect(f.updates).toEqual([
      {
        table: "posts",
        row: { media_width: 1080, media_height: 1920, duration_ms: 41_500 },
        where: { id: POST_ID, creator_id: ME },
      },
    ]);
  });

  it("the reads name the four columns, and FeedPost carries them", async () => {
    const { functions } = await withShapeOn();
    expect(functions.feedPostColumns()).toContain(
      `collab_brand,${MEDIA_SHAPE_COLUMNS},video_normalized`,
    );
    expect(functions.mediaShapeOf({ media_width: 1080, media_height: 1350 })).toEqual({
      media_width: 1080,
      media_height: 1350,
      duration_ms: null,
      caption_edited_at: null,
    });
  });

  it("the phone sends the posted file's size and the video's length", async () => {
    const { fields } = await withShapeOn();
    const reel = draft({ kind: "Reel", media: [video({ duration: 41.5 })] });
    expect(
      fields.newPostInput(
        reel,
        { cover: "u/c.jpg", media: "u/v.mp4", slides: [] },
        "Amina",
        fields.postedShape(reel, { width: 1080, height: 1920 }),
      ),
    ).toMatchObject({ media_width: 1080, media_height: 1920, duration_ms: 41_500 });
  });
});

describe("postedShape", () => {
  it("is the prepared size, and a Reel's or Video's length in ms", () => {
    expect(
      postedShape(draft({ kind: "Photo", media: [photo()] }), { width: 1152, height: 1440 }),
    ).toEqual({
      media_width: 1152,
      media_height: 1440,
    });
    expect(
      postedShape(draft({ kind: "Video", media: [video({ duration: 754.25 })] }), {
        width: 1920,
        height: 1080,
      }),
    ).toEqual({ media_width: 1920, media_height: 1080, duration_ms: 754_250 });
  });

  it("leaves out what it doesn't know or a CHECK would refuse", () => {
    expect(postedShape(draft({ kind: "Photo", media: [photo()] }), null)).toEqual({});
    expect(
      postedShape(draft({ kind: "Photo", media: [photo()] }), { width: 0, height: 0 }),
    ).toEqual({});
    expect(
      postedShape(draft({ kind: "Photo", media: [photo()] }), { width: 20000, height: 10 }),
    ).toEqual({});
    expect(postedShape(draft({ kind: "Reel", media: [video({ duration: null })] }), null)).toEqual(
      {},
    );
    expect(
      postedShape(draft({ kind: "Video", media: [video({ duration: Number.NaN })] }), null),
    ).toEqual({});
    expect(
      postedShape(draft({ kind: "Video", media: [video({ duration: 30_000 })] }), null),
    ).toEqual({});
  });
});

describe("first paint from the stored size (reels-rename 5.3 and 7.4)", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

  it("Home's card gives it to firstPaintRatio before the header, and skips the poster probe", () => {
    const src = read("src/components/ContentCard.tsx");
    expect(src).toContain(
      "firstPaintRatio(frameKind, { initial: initialRatio, stored, header: headerSize })",
    );
    expect(src).toMatch(/mediaRatio !== null \|\| headerSize \|\| hasStored\)/);
    // The Full chip knows a long video's length before its metadata.
    expect(src).toContain("seconds ?? storedSeconds(post)");
  });

  it("the Reels slide is laid out from it at first paint; the metadata still wins", () => {
    const src = read("src/components/reels/ReelsPage.tsx");
    expect(src).toContain("const stored = useMemo(() => storedRatio(given), [given]);");
    expect(src).toContain("const ratio = videoRatio ?? stored ?? posterRatio;");
    expect(src).toMatch(/posterIsVideo \|\| hasStored \|\|/);
    // An edited caption (3.7) shows on the slide and in its Post options.
    expect(src).toContain("const post = usePatched(given);");
  });
});
