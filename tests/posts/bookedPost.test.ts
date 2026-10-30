// createPost's booked path (src/lib/posts.server.ts, AD-SPEC phase 1b): a post for a brand booking is
// checked with SokoSauti (bookingFor), then made with its post_bookings row by create_booked_post
// (migration 0021) with the service role. The client's collab_brand is never used for it, a refusal
// posts nothing, and before 0021 is applied the post is made the plain way with SokoSauti's name for
// the brand.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { BookingRefusal, type CheckedBooking } from "../../src/lib/booked-posts.server";
import { CreateSchema, type CreatePostInput } from "../../src/lib/posts.functions";
import { WRONG_TYPE_FOR_BOOKING, createPostForUser } from "../../src/lib/posts.server";

type Row = Record<string, unknown>;

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const POST_ID = "44444444-4444-4444-8444-444444444444";
const BOOKING = "66666666-7777-4888-8999-000000000000";

const booking = (over: Partial<CheckedBooking> = {}): CheckedBooking => ({
  bookingId: BOOKING,
  campaignCode: "SS-66666666",
  endsAt: "2026-11-30T23:59:59+00:00",
  brand: {
    user_id: "brand-1",
    username: "kilimofresh",
    business_name: "Kilimo Fresh Ltd",
    logo_url: null,
  },
  slotsLeft: 2,
  ...over,
});

/** The creator's client (plain inserts) and the service role (create_booked_post, notifications). */
function fakes(
  rpcAnswer: { data: unknown; error: unknown } = {
    data: { post_id: POST_ID, duplicate: false },
    error: null,
  },
) {
  const plainInserts: Row[] = [];
  const notifications: Row[] = [];
  const rpcs: Array<{ fn: string; args: Row }> = [];
  const chain = (
    table: string,
    onInsert: (r: Row | Row[]) => { data: unknown; error: unknown },
  ) => {
    let payload: Row | Row[] | null = null;
    const b: Record<string, unknown> = {
      insert: (r: Row | Row[]) => {
        payload = r;
        return b;
      },
      select: () => b,
      eq: () => b,
      in: () => b,
      single: async () => (payload ? onInsert(payload) : { data: null, error: null }),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (ok: (v: unknown) => unknown) =>
        Promise.resolve(
          payload ? onInsert(payload) : { data: table === "profiles" ? [] : null, error: null },
        ).then(ok),
    };
    return b;
  };
  const supabase = {
    from: (table: string) =>
      chain(table, (r) => {
        plainInserts.push(r as Row);
        return { data: { id: (r as Row).id ?? "new" }, error: null };
      }),
  } as unknown as SupabaseClient;
  const admin = {
    from: (table: string) =>
      chain(table, (r) => {
        notifications.push(...(Array.isArray(r) ? r : [r]));
        return { data: null, error: null };
      }),
    rpc: async (fn: string, args: Row) => {
      rpcs.push({ fn, args });
      return rpcAnswer;
    },
  } as unknown as SupabaseClient;
  return { supabase, admin, plainInserts, notifications, rpcs };
}

function input(over: Partial<Row> = {}): CreatePostInput {
  return CreateSchema.parse({
    id: POST_ID,
    type: "Reel",
    title: "Kitenge reel",
    caption: "For the new shop",
    cover_url: `${ME}/1-abcde-cover.jpg`,
    media_url: `${ME}/1-abcde-media.mp4`,
    trailer_url: `${ME}/1-abcde-media.mp4`,
    collab_brand: "Whatever the phone sent",
    booking_id: BOOKING,
    content_type: "reel",
    ...over,
  });
}

describe("CreateSchema for a booked post", () => {
  it("takes a booking with its content type, and refuses one without", () => {
    expect(input()).toMatchObject({ booking_id: BOOKING, content_type: "reel" });
    expect(() => CreateSchema.parse({ ...input(), content_type: undefined })).toThrow(
      "content type",
    );
  });
});

describe("createPost's booked path", () => {
  it("checks the booking with SokoSauti, then makes the post and its row with the service role", async () => {
    const f = fakes();
    const bookingFor = vi.fn(async () => booking());
    await expect(
      createPostForUser(f.supabase, ME, input(), { admin: f.admin, bookingFor }),
    ).resolves.toEqual({
      id: POST_ID,
      booked: {
        campaignCode: "SS-66666666",
        brandName: "Kilimo Fresh Ltd",
        brandUsername: "kilimofresh",
      },
    });
    expect(bookingFor).toHaveBeenCalledWith(ME, BOOKING, "reel");
    expect(f.plainInserts).toEqual([]);
    expect(f.rpcs).toHaveLength(1);
    const { fn, args } = f.rpcs[0]!;
    expect(fn).toBe("create_booked_post");
    expect(args).toMatchObject({
      p_booking_id: BOOKING,
      p_campaign_code: "SS-66666666",
      p_content_type: "reel",
      p_slots_left: 2,
      p_brand_name: "Kilimo Fresh Ltd",
      p_brand_user_id: "brand-1",
      p_brand_username: "kilimofresh",
      p_ends_at: "2026-11-30T23:59:59+00:00",
    });
    // The post: the session's creator, the sanitised fields; the server's brand is set by SQL.
    expect(args.p_post).toMatchObject({
      id: POST_ID,
      creator_id: ME,
      type: "Reel",
      title: "Kitenge reel",
    });
  });

  it("a retry is a duplicate and notifies nobody again", async () => {
    const f = fakes({ data: { post_id: POST_ID, duplicate: true }, error: null });
    const made = await createPostForUser(f.supabase, ME, input({ caption: "with @amina" }), {
      admin: f.admin,
      bookingFor: async () => booking(),
    });
    expect(made).toMatchObject({ id: POST_ID, duplicate: true });
    expect(f.notifications).toEqual([]);
  });

  it("refuses a post that isn't the booked format, before asking anyone", async () => {
    const f = fakes();
    const bookingFor = vi.fn(async () => booking());
    await expect(
      createPostForUser(f.supabase, ME, input({ content_type: "video" }), {
        admin: f.admin,
        bookingFor,
      }),
    ).rejects.toThrow(WRONG_TYPE_FOR_BOOKING);
    await expect(
      createPostForUser(
        f.supabase,
        ME,
        input({ type: "Photo", media_url: null, trailer_url: null, content_type: "reel" }),
        {
          admin: f.admin,
          bookingFor,
        },
      ),
    ).rejects.toThrow(WRONG_TYPE_FOR_BOOKING);
    expect(bookingFor).not.toHaveBeenCalled();
    expect(f.rpcs).toEqual([]);
  });

  it("a photo can be booked as a photo or a post", async () => {
    for (const content_type of ["photo", "post"]) {
      const f = fakes();
      await createPostForUser(
        f.supabase,
        ME,
        input({ type: "Photo", media_url: null, trailer_url: null, content_type }),
        { admin: f.admin, bookingFor: async () => booking() },
      );
      expect(f.rpcs[0]!.args.p_content_type).toBe(content_type);
    }
  });

  it("refuses a file outside the creator's own folder (bad_file), and posts nothing", async () => {
    const f = fakes();
    const bookingFor = vi.fn(async () => booking());
    await expect(
      createPostForUser(f.supabase, ME, input({ cover_url: `${OTHER}/theirs.jpg` }), {
        admin: f.admin,
        bookingFor,
      }),
    ).rejects.toThrow("This post uses a file that isn't yours.");
    expect(bookingFor).not.toHaveBeenCalled();
    expect(f.plainInserts).toEqual([]);
  });

  it("passes SokoSauti's refusal on, and posts nothing", async () => {
    const f = fakes();
    await expect(
      createPostForUser(f.supabase, ME, input(), {
        admin: f.admin,
        bookingFor: async () => {
          throw new BookingRefusal("booking_closed");
        },
      }),
    ).rejects.toThrow("Uploads for this booking are closed. Nothing was posted.");
    expect(f.rpcs).toEqual([]);
    expect(f.plainInserts).toEqual([]);
  });

  it.each([
    [
      "type_full",
      "This booking already has every post of this kind it booked. Nothing was posted.",
    ],
    ["foreign_media", "This post uses a file that isn't yours."],
  ])("maps the database's %s to the create flow's message", async (sqlMessage, message) => {
    const f = fakes({ data: null, error: { code: "P0001", message: sqlMessage } });
    await expect(
      createPostForUser(f.supabase, ME, input(), {
        admin: f.admin,
        bookingFor: async () => booking(),
      }),
    ).rejects.toThrow(message);
  });

  it("before migration 0021: the plain post, with SokoSauti's brand name, never the phone's", async () => {
    const f = fakes({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function public.create_booked_post" },
    });
    const made = await createPostForUser(f.supabase, ME, input(), {
      admin: f.admin,
      bookingFor: async () => booking(),
    });
    expect(made).toEqual({ id: POST_ID });
    expect(f.plainInserts).toHaveLength(1);
    expect(f.plainInserts[0]).toMatchObject({
      id: POST_ID,
      creator_id: ME,
      collab_brand: "Kilimo Fresh Ltd",
    });
    expect(f.plainInserts[0]).not.toHaveProperty("booking_id");
    expect(f.plainInserts[0]).not.toHaveProperty("content_type");
  });

  it("a brand with no business name is named by its username", async () => {
    const f = fakes({ data: null, error: { code: "PGRST202", message: "no function" } });
    await createPostForUser(f.supabase, ME, input(), {
      admin: f.admin,
      bookingFor: async () =>
        booking({ brand: { user_id: "b", username: "duka", business_name: null, logo_url: null } }),
    });
    expect(f.plainInserts[0]).toMatchObject({ collab_brand: "@duka" });
  });

  it("a SokoSauti that answered from its booking list (no brand) posts the plain way", async () => {
    const f = fakes();
    await createPostForUser(f.supabase, ME, input(), {
      admin: f.admin,
      bookingFor: async () => null,
    });
    expect(f.rpcs).toEqual([]);
    expect(f.plainInserts[0]).toMatchObject({ collab_brand: "Whatever the phone sent" });
  });

  it("a post without a booking is unchanged: the creator's own Brand deal text", async () => {
    const f = fakes();
    const bookingFor = vi.fn();
    const { booking_id: _b, content_type: _c, ...free } = input();
    await createPostForUser(f.supabase, ME, free as CreatePostInput, {
      admin: f.admin,
      bookingFor,
    });
    expect(bookingFor).not.toHaveBeenCalled();
    expect(f.plainInserts[0]).toMatchObject({ collab_brand: "Whatever the phone sent" });
  });
});
