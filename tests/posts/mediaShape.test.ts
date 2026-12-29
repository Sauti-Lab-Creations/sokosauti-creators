// A post's stored shape (create-v3 v3b, migration 0025, MEDIA_SHAPE_ENABLED): what the phone sends
// (postedShape, newPostInput), what createPost writes (the plain and the booked path; it refuses no
// shape or length beyond CreateSchema's, which are 0025's CHECKs), and
// what the reads name. The flag is on since 0025 was applied (3 Nov 2026) and stays the kill switch:
// with it off, nothing about the four columns reaches the database.
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import type { CheckedBooking } from "../../src/lib/booked-posts.server";
import { postedShape } from "../../src/lib/create/postFields";
import {
  CreateSchema,
  MEDIA_SHAPE_COLUMNS,
  type CreatePostInput,
} from "../../src/lib/posts.functions";
import { fitLongEdge, wholeLongEdge } from "../../src/lib/create/compressImage";
import { shapeColumns } from "../../src/lib/posts.server";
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

/** posts.server, posts.functions and postFields with MEDIA_SHAPE_ENABLED set to `on`. */
async function withShape(on: boolean) {
  vi.resetModules();
  vi.doMock("@/components/create/flags", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    MEDIA_SHAPE_ENABLED: on,
  }));
  return {
    server: await import("../../src/lib/posts.server"),
    functions: await import("../../src/lib/posts.functions"),
    fields: await import("../../src/lib/create/postFields"),
  };
}
/** MEDIA_SHAPE_ENABLED on, as it ships since 3 Nov 2026. */
const withShapeOn = () => withShape(true);
/** MEDIA_SHAPE_ENABLED off: the kill switch, as before 0025 was applied. */
const withShapeOff = () => withShape(false);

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

/**
 * A lone photo's baked size at Original, as manager.ts bakes it: `wholeLongEdge` for its R card
 * (the photo's shape clamped to Home's 4:5 to 1.91:1), then `fitLongEdge`.
 */
function bakedWhole(w: number, h: number) {
  const card = Math.min(1.91, Math.max(0.8, w / h));
  return fitLongEdge(w, h, wholeLongEdge(w, h, card));
}

describe("the stored shape (create-v3 7)", () => {
  it("the bake keeps any photo's shape within 0025's CHECK: a scroll capture, a panorama", () => {
    // AGENTS.md: "Photos are stored whole: at Original, any shape"; only the long edge is capped.
    expect(bakedWhole(1080, 24000)).toEqual({ width: 108, height: 2400 }); // scroll capture, 1:22
    expect(bakedWhole(1080, 30000)).toEqual({ width: 86, height: 2400 }); // 1:28
    expect(bakedWhole(18000, 800)).toEqual({ width: 2400, height: 107 }); // 22.5:1
    expect(bakedWhole(1080, 3_000_000)).toEqual({ width: 1, height: 2400 }); // never below 1 px
    for (const [w, h] of [
      [1080, 24000],
      [18000, 800],
      [1080, 3_000_000],
    ]) {
      const baked = bakedWhole(w, h);
      expect(() => photoInput(baked.width, baked.height)).not.toThrow();
    }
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
});

describe("createPost with MEDIA_SHAPE_ENABLED off (the kill switch)", () => {
  it("drops the shape before the insert and checks nothing", async () => {
    const { server } = await withShapeOff();
    const f = fakes();
    await server.createPostForUser(f.supabase, ME, photoInput(1440, 480), { admin: f.admin });
    await server.createPostForUser(f.supabase, ME, input({ duration_ms: 200_000 }), {
      admin: f.admin,
    });
    for (const row of f.inserts) {
      expect(row).not.toHaveProperty("media_width");
      expect(row).not.toHaveProperty("media_height");
      expect(row).not.toHaveProperty("duration_ms");
      expect(row).not.toHaveProperty("caption_edited_at");
    }
    expect(f.inserts).toHaveLength(2);
  });

  it("the reads name none of 0025's columns", async () => {
    const { functions } = await withShapeOff();
    expect(functions.feedPostColumns()).not.toMatch(/media_width|duration_ms|caption_edited_at/);
    expect(functions.feedPostColumns({ watchStats: true })).not.toMatch(/media_width/);
    expect(functions.mediaShapeOf({ media_width: 1, media_height: 2, duration_ms: 3 })).toEqual({});
  });

  it("the phone sends none of it", async () => {
    const { fields } = await withShapeOff();
    const d = draft({ kind: "Reel", media: [video({ duration: 41.5 })] });
    const sent = fields.newPostInput(
      d,
      { cover: "u/c.jpg", media: "u/v.mp4", slides: [] },
      "Amina",
      fields.postedShape(d, { width: 1080, height: 1920 }),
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

  it("refuses no shape and no length: every photo the bake makes goes in, as with it off", async () => {
    // A 1:20 to 20:1 bound refused a long scroll capture and a panorama that main posts whole,
    // and the phone read the refusal as an unreadable file. 0025's CHECK (1 to 16384 a side) is
    // the only bound.
    const { server } = await withShapeOn();
    const f = fakes();
    const posts: Array<[CreatePostInput, number | null, number | null]> = [
      [photoInput(1152, 1440), 1440, null], // 4:5
      [photoInput(1080, 1920), 1920, null], // 9:16
      [photoInput(665, 1440), 1440, null], // 9:19.5
      [photoInput(70, 1440), 1440, null], // narrower than 1:20
      [photoInput(108, 2400), 2400, null], // a 1080 × 24000 scroll capture, baked
      [photoInput(2400, 107), 107, null], // an 18000 × 800 panorama, baked
      [photoInput(1, 2400), 2400, null], // the narrowest the bake can make
      [photoInput(900, 300, `${ME}/1-abcde-cover.gif`), 300, null], // a GIF, its own shape
      [input({ duration_ms: 95_000 }), null, 95_000],
      [
        input({ type: "Video", duration_ms: 3_600_000, media_width: 1920, media_height: 1080 }),
        1080,
        3_600_000,
      ],
    ];
    for (const [post] of posts) {
      await expect(
        server.createPostForUser(f.supabase, ME, post, { admin: f.admin }),
      ).resolves.toMatchObject({ id: POST_ID });
    }
    expect(f.inserts.map((r) => [r.media_height, r.duration_ms])).toEqual(
      posts.map(([, h, ms]) => [h, ms]),
    );
    expect(f.inserts[4]).toMatchObject({ media_width: 108, media_height: 2400 });
    expect(f.inserts[5]).toMatchObject({ media_width: 2400, media_height: 107 });
  });

  it("names no shape refusal: createPost has no shape check, the phone no shape error", async () => {
    const { server } = await withShapeOn();
    expect(Object.keys(server)).not.toContain("shapeFits");
    expect(Object.keys(server)).not.toContain("SHAPE_DOES_NOT_FIT");
    const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
    expect(src("src/lib/upload/errors.ts")).not.toMatch(/shape or length/i);
    expect(src("src/lib/posts.shared.ts")).not.toMatch(/PHOTO_RATIO_(MIN|MAX)/);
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
