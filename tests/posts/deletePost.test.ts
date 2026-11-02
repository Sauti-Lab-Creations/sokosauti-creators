// The creator's own delete on the server (create-v3 3.6, src/lib/posts.server.ts deletePostForUser):
// deleteOwnPost decides what happens to the post (booked-posts.server.ts, tested in
// tests/collab/deleteBooked.test.ts), then, with DELETE_POST_FILES (owner decision OD-2, on from
// launch), the files of a post that wasn't a paid partnership are queued for the storage cleanup
// worker: only the creator's own folder and a normalised trailer the post pointed at, never a file a
// child-safety report or an open report holds, booked media or a brand's ad copy. The error codes
// the phone reads are pinned too.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  outcome: { booked: false } as Record<string, unknown>,
  deleteFails: null as Error | null,
  deleted: [] as string[],
}));

vi.mock("@/lib/booked-posts.server", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/lib/booked-posts.server")>();
  return {
    ...real,
    deleteOwnPost: async (_s: unknown, _a: unknown, _u: string, postId: string) => {
      if (h.deleteFails) throw h.deleteFails;
      h.deleted.push(postId);
      return h.outcome;
    },
  };
});

import {
  DELETE_POST_FILES,
  deletePostForUser,
  deletedPostPaths,
  pgArray,
  queueDeletedPostFiles,
} from "../../src/lib/posts.server";
import { NORM_TRAILER, storagePath } from "../../src/lib/reports.server";
import { DELETE_ERROR_MESSAGE, deleteErrorCode } from "../../src/lib/posts.shared";
import { UserFacingError, toPublicError } from "../../src/lib/userFacingError";

type Row = Record<string, unknown>;

const ME = "11111111-1111-4111-8111-111111111111";
const HELPER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const POST = "44444444-4444-4444-8444-444444444444";
const withdraw = vi.fn();

/** Parses the quoted array literal pgArray makes (the `ov` filter's value). */
function parseArray(lit: string): string[] {
  expect(lit.startsWith("{") && lit.endsWith("}")).toBe(true);
  const out: string[] = [];
  const body = lit.slice(1, -1);
  let i = 0;
  while (i < body.length) {
    expect(body[i]).toBe('"');
    let v = "";
    i += 1;
    while (body[i] !== '"') {
      if (body[i] === "\\") i += 1;
      v += body[i];
      i += 1;
    }
    out.push(v);
    i += 2; // the closing quote and the comma
  }
  return out;
}

/**
 * The tables deletePostForUser reads and writes: posts, content_reports, brand_ad_copies (absent
 * before 0023) and storage_cleanup_queue, plus the frozen_booked_media rpc (absent before 0021).
 */
function fakeAdmin(
  tables: Record<string, Row[]>,
  opts: { frozen?: string[] | null; fail?: string } = {},
) {
  const reads: string[] = [];
  function from(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    let upserted: Row[] | null = null;
    let limitN: number | null = null;
    const exec = () => {
      reads.push(table);
      if (opts.fail === table) return { data: null, error: { message: `${table} down` } };
      if (!(table in tables)) {
        return {
          data: null,
          error: { code: "PGRST205", message: `Could not find the table 'public.${table}'` },
        };
      }
      if (upserted) {
        const rows = tables[table]!;
        for (const r of upserted) {
          if (!rows.some((x) => x.bucket_id === r.bucket_id && x.path === r.path)) rows.push(r);
        }
        return { data: null, error: null };
      }
      const rows = tables[table]!.filter((r) => filters.every((f) => f(r)));
      return { data: limitN == null ? rows : rows.slice(0, limitN), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
      overlaps: (c: string, lit: string) => {
        const want = parseArray(lit);
        filters.push(
          (r) => Array.isArray(r[c]) && (r[c] as string[]).some((x) => want.includes(x)),
        );
        return b;
      },
      limit: (n: number) => ((limitN = n), b),
      upsert: (rows: Row[], o: { onConflict: string; ignoreDuplicates: boolean }) => {
        expect(o).toEqual({ onConflict: "bucket_id,path", ignoreDuplicates: true });
        upserted = rows;
        return b;
      },
      maybeSingle: async () => {
        const res = exec();
        return {
          data: Array.isArray(res.data) ? (res.data[0] ?? null) : res.data,
          error: res.error,
        };
      },
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve(exec()).then(ok, bad),
    };
    return b;
  }
  const client = {
    from,
    rpc: async (fn: string, args: { p_names: string[] }) => {
      if (fn !== "frozen_booked_media") throw new Error(`unexpected rpc ${fn}`);
      if (opts.frozen === null || opts.frozen === undefined) {
        return {
          data: null,
          error: { code: "PGRST202", message: `Could not find the function public.${fn}` },
        };
      }
      return { data: args.p_names.filter((p) => opts.frozen!.includes(p)), error: null };
    },
  } as unknown as SupabaseClient;
  return { client, tables, reads };
}

const URL = (path: string) =>
  `https://proj.supabase.co/storage/v1/object/public/creator-media/${encodeURI(path)}`;

const postRow = (over: Row = {}): Row => ({
  id: POST,
  creator_id: ME,
  cover_url: `${ME}/1700000000000-cover.jpg`,
  media_url: `${ME}/1700000000000-clip.mp4`,
  trailer_url: `${HELPER}/1700000000999-norm.mp4`,
  slides: [],
  collab_brand: null,
  ...over,
});

function setup(post: Row | null, extra: Record<string, Row[]> = {}, opts = {}) {
  return fakeAdmin(
    {
      posts: post ? [post] : [],
      content_reports: [],
      brand_ad_copies: [],
      storage_cleanup_queue: [],
      ...extra,
    },
    opts,
  );
}

const queued = (db: { tables: Record<string, Row[]> }) =>
  db.tables.storage_cleanup_queue!.map((r) => `${r.bucket_id}:${r.path}`).sort();

beforeEach(() => {
  h.outcome = { booked: false };
  h.deleteFails = null;
  h.deleted = [];
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("which files a deleted post may clean up", () => {
  it("the creator's own folder and a normalised trailer it pointed at, deduplicated", () => {
    expect(DELETE_POST_FILES).toBe(true);
    expect(
      deletedPostPaths(
        ME,
        {
          cover_url: URL(`${ME}/a cover, 1.jpg`),
          media_url: `${ME}/clip.mp4`,
          trailer_url: `${HELPER}/1700000000999-norm.mp4`,
          slides: [
            `${ME}/clip.mp4`,
            `${OTHER}/theirs.jpg`,
            `avatars/${ME}/me.jpg`,
            "https://cdn.example/x.jpg",
            `${ME}/../${OTHER}/x.jpg`,
          ],
        },
        storagePath,
        NORM_TRAILER,
      ).sort(),
    ).toEqual([`${ME}/a cover, 1.jpg`, `${ME}/clip.mp4`, `${HELPER}/1700000000999-norm.mp4`]);
  });

  it("quotes every element of an overlap filter, so a comma or a brace can't split a path", () => {
    expect(pgArray(["a/b,c.jpg", 'd/"e}.jpg', "f\\g"])).toBe(
      '{"a/b,c.jpg","d/\\"e}.jpg","f\\\\g"}',
    );
    expect(parseArray(pgArray(["a/b,c.jpg", 'd/"e}.jpg']))).toEqual(["a/b,c.jpg", 'd/"e}.jpg']);
  });
});

describe("deletePostForUser", () => {
  it("a post that wasn't a paid partnership: deleted, then its files queued in creator-media", async () => {
    const db = setup(postRow({ slides: [`${ME}/s1.jpg`, `${ME}/s1.jpg`] }));
    await expect(deletePostForUser(db.client, db.client, ME, POST, withdraw)).resolves.toEqual({
      booked: false,
    });
    expect(h.deleted).toEqual([POST]);
    expect(queued(db)).toEqual([
      `creator-media:${ME}/1700000000000-clip.mp4`,
      `creator-media:${ME}/1700000000000-cover.jpg`,
      `creator-media:${ME}/s1.jpg`,
      `creator-media:${HELPER}/1700000000999-norm.mp4`,
    ]);
    // Read before the delete: afterwards the row is gone.
    expect(db.reads[0]).toBe("posts");
  });

  it("a booked post, a self-declared deal, a post that was already gone or the flag off: nothing queued", async () => {
    for (const [outcome, post, files] of [
      [{ booked: true, outcome: "withdrawn", brand: {} }, postRow(), true],
      [{ booked: true, outcome: "kept", brand: {} }, postRow(), true],
      [{ booked: false }, postRow({ collab_brand: "Java House" }), true],
      [{ booked: false, gone: true }, postRow(), true],
      [{ booked: false }, postRow(), false],
    ] as const) {
      h.outcome = { ...outcome };
      const db = setup(post);
      await deletePostForUser(db.client, db.client, ME, POST, withdraw, { files });
      expect(queued(db)).toEqual([]);
    }
  });

  it("never another account's post (deleteOwnPost refuses it) and never another folder's file", async () => {
    h.deleteFails = new Error("Not authorized");
    const db = setup(postRow({ creator_id: OTHER, cover_url: `${OTHER}/c.jpg` }));
    await expect(deletePostForUser(db.client, db.client, ME, POST, withdraw)).rejects.toThrow(
      "Not authorized",
    );
    expect(queued(db)).toEqual([]);
  });

  it("a file a child-safety report holds (not dismissed) stays; a dismissed one's goes", async () => {
    const cover = `${ME}/1700000000000-cover.jpg`;
    const media = `${ME}/1700000000000-clip.mp4`;
    const db = setup(postRow({ trailer_url: null }), {
      content_reports: [
        {
          id: "r1",
          reason: "child_safety",
          status: "actioned",
          target_type: "profile",
          target_id: ME,
          evidence_paths: [cover],
        },
        {
          id: "r2",
          reason: "child_safety",
          status: "dismissed",
          target_type: "profile",
          target_id: ME,
          evidence_paths: [media],
        },
      ],
    });
    await deletePostForUser(db.client, db.client, ME, POST, withdraw);
    expect(queued(db)).toEqual([`creator-media:${media}`]);
  });

  it("an open report: the files it lists stay, and a report about this post keeps them all", async () => {
    const cover = `${ME}/1700000000000-cover.jpg`;
    let db = setup(postRow({ trailer_url: null }), {
      content_reports: [
        {
          id: "r1",
          reason: "harassment",
          status: "open",
          target_type: "profile",
          target_id: ME,
          evidence_paths: [cover],
        },
        {
          id: "r2",
          reason: "scam",
          status: "actioned",
          target_type: "profile",
          target_id: ME,
          evidence_paths: [`${ME}/1700000000000-clip.mp4`],
        },
      ],
    });
    await deletePostForUser(db.client, db.client, ME, POST, withdraw);
    expect(queued(db)).toEqual([`creator-media:${ME}/1700000000000-clip.mp4`]);

    db = setup(postRow(), {
      content_reports: [
        {
          id: "r3",
          reason: "sexual",
          status: "open",
          target_type: "post",
          target_id: POST,
          evidence_paths: [],
        },
      ],
    });
    await deletePostForUser(db.client, db.client, ME, POST, withdraw);
    expect(queued(db)).toEqual([]);
  });

  it("booked media (frozen_booked_media) and a brand's live ad copy keep their files", async () => {
    const cover = `${ME}/1700000000000-cover.jpg`;
    const media = `${ME}/1700000000000-clip.mp4`;
    const db = setup(
      postRow(),
      {
        brand_ad_copies: [
          { asset_id: "a1", status: "copying", source_paths: [media] },
          { asset_id: "a2", status: "purged", source_paths: [`${HELPER}/1700000000999-norm.mp4`] },
        ],
      },
      { frozen: [cover] },
    );
    await deletePostForUser(db.client, db.client, ME, POST, withdraw);
    expect(queued(db)).toEqual([`creator-media:${HELPER}/1700000000999-norm.mp4`]);
  });

  it("before 0021 and 0023 (no frozen_booked_media, no brand_ad_copies): the safety checks still run", async () => {
    const db = fakeAdmin({
      posts: [postRow({ trailer_url: null })],
      content_reports: [
        {
          id: "r1",
          reason: "child_safety",
          status: "open",
          target_type: "profile",
          target_id: ME,
          evidence_paths: [`${ME}/1700000000000-cover.jpg`],
        },
      ],
      storage_cleanup_queue: [],
    });
    await deletePostForUser(db.client, db.client, ME, POST, withdraw);
    expect(queued(db)).toEqual([`creator-media:${ME}/1700000000000-clip.mp4`]);
  });

  it("a hold that can't be read queues nothing, and the delete still answers", async () => {
    for (const fail of ["content_reports", "brand_ad_copies", "storage_cleanup_queue"]) {
      const db = setup(postRow(), {}, { fail });
      await expect(deletePostForUser(db.client, db.client, ME, POST, withdraw)).resolves.toEqual({
        booked: false,
      });
      expect(queued(db)).toEqual([]);
    }
    // The post's own row can't be read first: deleted all the same, nothing queued.
    const db = setup(postRow(), {}, { fail: "posts" });
    await expect(deletePostForUser(db.client, db.client, ME, POST, withdraw)).resolves.toEqual({
      booked: false,
    });
    expect(h.deleted).toContain(POST);
    expect(queued(db)).toEqual([]);
  });

  it("queuing twice adds nothing (the upsert ignores duplicates)", async () => {
    const db = setup(postRow());
    await queueDeletedPostFiles(db.client, ME, POST, postRow() as never);
    await queueDeletedPostFiles(db.client, ME, POST, postRow() as never);
    expect(queued(db)).toHaveLength(3);
  });
});

describe("the codes the phone reads (DeleteErrorCode)", () => {
  it("a suspended account, someone else's post, anything else", () => {
    expect(deleteErrorCode(new Error("account_suspended"))).toBe("account_suspended");
    // 0019's guard, as PostgREST words it for the creator's own session.
    expect(deleteErrorCode({ code: "42501", message: "account_suspended" })).toBe(
      "account_suspended",
    );
    expect(deleteErrorCode(new Error("Not authorized"))).toBe("not_authorized");
    expect(deleteErrorCode(new Error("not_authorized"))).toBe("not_authorized");
    expect(deleteErrorCode(new Error("Couldn't delete this post. Try again."))).toBe("failed");
    expect(deleteErrorCode(new TypeError("Failed to fetch"))).toBe("failed");
    expect(deleteErrorCode(null)).toBe("failed");
  });

  // user-safe-errors 5B.2: deletePost now answers with a sentence and the code beside it.
  it("reads deletePost's code, whatever its words", () => {
    for (const code of ["account_suspended", "not_authorized", "failed"] as const) {
      const answer = new UserFacingError(DELETE_ERROR_MESSAGE[code], code);
      expect(deleteErrorCode(answer)).toBe(code);
      expect(answer.message).not.toMatch(/_/);
    }
    // A technical error the server boundary replaced is just a failure to try again.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(deleteErrorCode(toPublicError(new Error("Unauthorized: Invalid token")))).toBe("failed");
    log.mockRestore();
  });
});
