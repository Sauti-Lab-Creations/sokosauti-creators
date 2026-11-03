import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FIRST_READ_BYTES,
  looksLikeMp4,
  mp4DurationMs,
  mp4Tracks,
  type RangeReader,
} from "../../src/lib/media/mp4Duration";

// Security week 1, audit CR-S3: a Premium helper's re-encode of another creator's video goes to a
// private staging path; the server copies it into the OWNER's folder, checks the copy (an MP4 as long
// as the original, a plausible size), points the post at the copy and removes the staged file. The
// helper never keeps write access to a file a post plays. Here: the MP4 length reader on built files,
// and acceptCommunityNormalized against a fake Supabase and storage.

// ---- tiny MP4 builder ------------------------------------------------------------------------------
function box(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(body, 8);
  return out;
}
function mvhd(timescale: number, duration: number, version: 0 | 1 = 0): Uint8Array {
  const body = new Uint8Array(version === 1 ? 108 : 96);
  const v = new DataView(body.buffer);
  body[0] = version;
  if (version === 1) {
    v.setUint32(20, timescale);
    v.setUint32(24, Math.floor(duration / 2 ** 32));
    v.setUint32(28, duration % 2 ** 32);
  } else {
    v.setUint32(12, timescale);
    v.setUint32(16, duration);
  }
  return box("mvhd", body);
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const ftyp = () => box("ftyp", new TextEncoder().encode("isom\0\0\0\0isomavc1"));
const u32s = (...n: number[]) => {
  const out = new Uint8Array(n.length * 4);
  n.forEach((v, i) => new DataView(out.buffer).setUint32(i * 4, v));
  return out;
};
/** A track as a player reads it: hdlr's kind, mdhd's length and the samples' (stts) total, in ms. */
type Track = { kind: string; ms: number; samplesMs?: number };
function trak(t: Track): Uint8Array {
  // timescale 1000; one sample lasting the whole track (enough for the reader's sums).
  const mdhd = box("mdhd", concat(u32s(0, 0, 0, 1000, t.ms), new Uint8Array(4)));
  const hdlr = box(
    "hdlr",
    concat(u32s(0, 0), new TextEncoder().encode(t.kind), new Uint8Array(13)),
  );
  const stts = box("stts", u32s(0, 1, 1, t.samplesMs ?? t.ms));
  return box("trak", box("mdia", concat(mdhd, hdlr, box("minf", box("stbl", stts)))));
}
/**
 * An MP4 whose header (mvhd) says `ms` milliseconds: moov first (faststart) or after a big mdat. Its
 * tracks are a video and a sound track as long as the header says, unless `tracks` says otherwise.
 */
function mp4(
  ms: number,
  opts: { moovLast?: boolean; mdatBytes?: number; version?: 0 | 1; tracks?: Track[] } = {},
): Uint8Array {
  const tracks = opts.tracks ?? [
    { kind: "vide", ms },
    { kind: "soun", ms },
  ];
  const moov = box("moov", concat(mvhd(1000, ms, opts.version ?? 0), ...tracks.map(trak)));
  const mdat = box("mdat", new Uint8Array(opts.mdatBytes ?? 1024));
  return opts.moovLast ? concat(ftyp(), mdat, moov) : concat(ftyp(), moov, mdat);
}
function reader(bytes: Uint8Array) {
  const reads: Array<[number, number]> = [];
  const read: RangeReader = async (start, length) => {
    reads.push([start, length]);
    return bytes.subarray(start, Math.min(bytes.length, start + length));
  };
  return { read, reads };
}

describe("an MP4's length from its boxes", () => {
  it("a faststart file (moov first) is read in one request", async () => {
    const file = mp4(12_345);
    const r = reader(file);
    expect(await mp4DurationMs(r.read, file.length)).toBe(12_345);
    expect(r.reads).toEqual([[0, FIRST_READ_BYTES]]);
  });

  it("moov after a large mdat is found by walking box headers, without reading the media", async () => {
    const file = mp4(61_000, { moovLast: true, mdatBytes: 300_000 });
    const r = reader(file);
    expect(await mp4DurationMs(r.read, file.length)).toBe(61_000);
    const bytesRead = r.reads.reduce((n, [, len]) => n + len, 0);
    expect(bytesRead).toBeLessThan(FIRST_READ_BYTES + 1024);
  });

  it("reads version 1 movie headers and a 64-bit box size", async () => {
    const v1 = mp4(90_000, { version: 1 });
    expect(await mp4DurationMs(reader(v1).read, v1.length)).toBe(90_000);
    // mdat with size 1 and a 64-bit largesize, then moov.
    const big = new Uint8Array(16 + 2000);
    const dv = new DataView(big.buffer);
    dv.setUint32(0, 1);
    big.set(new TextEncoder().encode("mdat"), 4);
    dv.setUint32(8, 0);
    dv.setUint32(12, big.length);
    const moov = box("moov", mvhd(600, 600 * 7));
    const file = concat(ftyp(), big, moov);
    expect(await mp4DurationMs(reader(file).read, file.length)).toBe(7000);
  });

  it("answers null, never a guess, for what isn't a readable MP4", async () => {
    const junk = new TextEncoder().encode("<html>" + "x".repeat(200) + "</html>");
    expect(await mp4DurationMs(reader(junk).read, junk.length)).toBeNull();
    const noMoov = concat(ftyp(), box("mdat", new Uint8Array(100)));
    expect(await mp4DurationMs(reader(noMoov).read, noMoov.length)).toBeNull();
    const zeroScale = concat(ftyp(), box("moov", mvhd(0, 100)));
    expect(await mp4DurationMs(reader(zeroScale).read, zeroScale.length)).toBeNull();
    const failing: RangeReader = async () => {
      throw new Error("network");
    };
    expect(await mp4DurationMs(failing, 5000)).toBeNull();
    expect(looksLikeMp4(mp4(1000).subarray(0, 16))).toBe(true);
    expect(looksLikeMp4(junk.subarray(0, 16))).toBe(false);
  });

  it("reads each track's kind and lengths, not only the header the file writes (attack review ATK-M1)", async () => {
    const file = mp4(15_000, {
      tracks: [
        { kind: "vide", ms: 3_000 },
        { kind: "soun", ms: 3_000, samplesMs: 2_900 },
      ],
    });
    expect(await mp4DurationMs(reader(file).read, file.length)).toBe(15_000);
    expect(await mp4Tracks(reader(file).read, file.length)).toEqual([
      { kind: "vide", mediaMs: 3_000, samplesMs: 3_000, samples: 1 },
      { kind: "soun", mediaMs: 3_000, samplesMs: 2_900, samples: 1 },
    ]);
    const empty = mp4(15_000, { tracks: [] });
    expect(await mp4Tracks(reader(empty).read, empty.length)).toEqual([]);
    const junk = new TextEncoder().encode("<html>" + "x".repeat(200) + "</html>");
    expect(await mp4Tracks(reader(junk).read, junk.length)).toBeNull();
  });
});

// ---- the server's acceptance -----------------------------------------------------------------------
const HELPER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const POST = "00000000-0000-4000-8000-000000000101";
const TOKEN = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";
const NOW = Date.parse("2026-11-03T12:00:00Z");
const STAGED = `${HELPER}/${POST}/${TOKEN}.mp4`;
const DEST = `${OWNER}/${NOW}-norm.mp4`;

type Op = [string, ...unknown[]];
type Call = { table: string; ops: Op[] };
const calls: Call[] = [];
const storageOps: Array<{ bucket: string; op: string; args: unknown[] }> = [];
/** Files by "bucket/path". */
const files = new Map<string, { bytes: Uint8Array; mimetype: string }>();
let claim: Record<string, unknown> | null;
let post: Record<string, unknown> | null;
let bookings: unknown[];
let updateMatches: boolean;
type Hold = { post_id: string; reason: string; refusals: number; hold_until: string };
/** video_normalization_holds (review R1), by post id. */
const holds = new Map<string, Hold>();
/** The oldest un-normalised videos, as nextCommunityVideoToNormalize's query finds them. */
let candidates: Array<{
  id: string;
  media_url: string;
  creator_id: string;
  duration_ms: number | null;
}>;
const insertedClaims: Record<string, unknown>[] = [];
const NEW_TOKEN = "f9f9f9f9-f9f9-4f9f-8f9f-f9f9f9f9f9f9";

function table(name: string) {
  const call: Call = { table: name, ops: [] };
  calls.push(call);
  const chain: Record<string, unknown> = {};
  for (const op of [
    "select",
    "eq",
    "neq",
    "lt",
    "gt",
    "not",
    "limit",
    "update",
    "delete",
    "insert",
    "upsert",
    "in",
    "order",
  ]) {
    chain[op] = (...args: unknown[]) => {
      call.ops.push([op, ...args]);
      return chain;
    };
  }
  const has = (op: string) => call.ops.some(([o]) => o === op);
  const arg = (op: string, i = 1) => call.ops.find(([o]) => o === op)?.[i];
  const answer = () => {
    if (name === "video_normalization_claims") {
      if (has("insert")) {
        insertedClaims.push(arg("insert") as Record<string, unknown>);
        return { data: { claim_token: NEW_TOKEN }, error: null };
      }
      if (has("delete")) return { data: [], error: null };
      if (has("eq")) return { data: claim, error: null };
      return { data: claim ? [claim] : [], error: null };
    }
    if (name === "video_normalization_holds") {
      if (has("upsert")) {
        const row = arg("upsert") as Hold;
        holds.set(row.post_id, { ...row });
        return { data: null, error: null };
      }
      if (has("eq")) return { data: holds.get(String(arg("eq", 2))) ?? null, error: null };
      const after = String(arg("gt", 2));
      return {
        data: [...holds.values()]
          .filter((h) => h.hold_until > after)
          .map((h) => ({ post_id: h.post_id })),
        error: null,
      };
    }
    if (name === "posts" && has("update"))
      return { data: updateMatches ? [{ id: POST }] : [], error: null };
    if (name === "posts" && has("order")) {
      const not = call.ops.find(([o, col]) => o === "not" && col === "id")?.[3] as
        | string
        | undefined;
      const left = new Set((not ?? "()").slice(1, -1).split(",").filter(Boolean));
      const limit = Number(arg("limit") ?? Infinity);
      return { data: candidates.filter((c) => !left.has(c.id)).slice(0, limit), error: null };
    }
    if (name === "posts") return { data: post, error: null };
    if (name === "post_bookings") return { data: bookings, error: null };
    return { data: null, error: null };
  };
  chain.maybeSingle = () => Promise.resolve(answer());
  chain.single = () => Promise.resolve(answer());
  chain.then = (res: (v: unknown) => unknown) => Promise.resolve(answer()).then(res);
  return chain;
}
const admin = {
  from: table,
  storage: {
    from(bucket: string) {
      const log = (op: string, ...args: unknown[]) => storageOps.push({ bucket, op, args });
      return {
        async list(dir: string, { search }: { search: string }) {
          log("list", dir, search);
          const f = files.get(`${bucket}/${dir}/${search}`);
          return {
            data: f
              ? [{ name: search, metadata: { size: f.bytes.length, mimetype: f.mimetype } }]
              : [],
            error: null,
          };
        },
        async copy(from: string, to: string, opts: { destinationBucket: string }) {
          log("copy", from, to, opts);
          const f = files.get(`${bucket}/${from}`);
          if (!f) return { data: null, error: { message: "not found" } };
          files.set(`${opts.destinationBucket}/${to}`, f);
          return { data: { path: to }, error: null };
        },
        async createSignedUrl(path: string) {
          log("sign", path);
          return { data: { signedUrl: `https://storage.invalid/${bucket}/${path}` }, error: null };
        },
        async remove(paths: string[]) {
          log("remove", paths);
          for (const p of paths) files.delete(`${bucket}/${p}`);
          return { data: [], error: null };
        },
      };
    },
  },
};
/** Serves the fake storage's files to signed URLs, honouring Range. */
const fetchImpl = (async (url: string, init?: { headers?: Record<string, string> }) => {
  const key = url.replace("https://storage.invalid/", "");
  const f = files.get(key);
  if (!f) return new Response(null, { status: 404 });
  const m = /bytes=(\d+)-(\d+)/.exec(init?.headers?.Range ?? "");
  const [s, e] = m ? [Number(m[1]), Number(m[2])] : [0, f.bytes.length - 1];
  return new Response(f.bytes.slice(s, e + 1), { status: m ? 206 : 200 });
}) as unknown as typeof fetch;

const {
  acceptCommunityNormalized,
  claimNextCommunityVideo,
  durationMatches,
  HOLD_MS,
  holdPost,
  NORMALIZE_WORDS,
  refusalHoldMs,
  skipCommunityVideo,
  stagingPath,
} = await import("../../src/lib/community-normalize.server");
const accept = (helper = HELPER, token = TOKEN) =>
  acceptCommunityNormalized(admin as never, helper, POST, token, { fetchImpl, now: NOW });
async function refusal(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as { message: string; code?: string };
  }
  throw new Error("expected a refusal");
}
const postUpdate = () =>
  calls.find((c) => c.table === "posts" && c.ops.some(([o]) => o === "update"));
const claimDeleted = () =>
  calls.some(
    (c) => c.table === "video_normalization_claims" && c.ops.some(([o]) => o === "delete"),
  );
const removed = (bucket: string) =>
  storageOps
    .filter((o) => o.bucket === bucket && o.op === "remove")
    .flatMap((o) => o.args[0] as string[]);

beforeEach(() => {
  calls.length = 0;
  storageOps.length = 0;
  files.clear();
  holds.clear();
  insertedClaims.length = 0;
  candidates = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  claim = {
    post_id: POST,
    claimed_by: HELPER,
    claim_token: TOKEN,
    expires_at: new Date(NOW + 5 * 60_000).toISOString(),
    source_size: 400_000,
    source_duration_ms: 15_000,
  };
  post = { id: POST, creator_id: OWNER, type: "Video", video_normalized: false };
  bookings = [];
  updateMatches = true;
  // The helper's 15-second re-encode, staged at its claim's path.
  files.set(`normalize-staging/${STAGED}`, {
    bytes: mp4(15_040, { mdatBytes: 300_000 }),
    mimetype: "video/mp4",
  });
});

describe("the community normaliser's server check", () => {
  it("copies the staged file into the owner's folder, plays the copy, and clears the staging", async () => {
    expect(stagingPath(HELPER, POST, TOKEN)).toBe(STAGED);
    expect(await accept()).toEqual({ ok: true });
    const copy = storageOps.find((o) => o.op === "copy")!;
    expect(copy.bucket).toBe("normalize-staging");
    expect(copy.args).toEqual([STAGED, DEST, { destinationBucket: "creator-media" }]);
    // The post plays the owner-folder copy; media_url (the original) is untouched.
    const update = postUpdate()!;
    expect(update.ops.find(([o]) => o === "update")?.[1]).toEqual({
      trailer_url: DEST,
      video_normalized: true,
    });
    expect(update.ops).toContainEqual(["eq", "video_normalized", false]);
    expect(DEST.startsWith(`${OWNER}/`)).toBe(true);
    expect(removed("normalize-staging")).toEqual([STAGED]);
    expect(files.has(`creator-media/${DEST}`)).toBe(true);
    expect(claimDeleted()).toBe(true);
  });

  it("checks the copy, not the staged file (nothing can be swapped between the check and the post)", async () => {
    await accept();
    const signed = storageOps.filter((o) => o.op === "sign").map((o) => `${o.bucket}/${o.args[0]}`);
    expect(signed.length).toBeGreaterThan(0);
    expect(signed.every((s) => s === `creator-media/${DEST}`)).toBe(true);
  });

  it("someone else's claim, or a wrong token: nothing copied, nothing played, the claim untouched", async () => {
    const other = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    expect((await refusal(accept(other))).message).toBe(NORMALIZE_WORDS.noClaim);
    expect((await refusal(accept(HELPER, "f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2"))).code).toBe(
      "not_found",
    );
    expect(storageOps.some((o) => o.op === "copy")).toBe(false);
    expect(postUpdate()).toBeUndefined();
    expect(claimDeleted()).toBe(false);
  });

  it("a re-encode of another length is refused and its copy removed (a different video)", async () => {
    files.set(`normalize-staging/${STAGED}`, {
      bytes: mp4(42_000, { mdatBytes: 300_000 }),
      mimetype: "video/mp4",
    });
    const e = await refusal(accept());
    expect(e).toMatchObject({ message: NORMALIZE_WORDS.rejected, code: "refused" });
    expect(postUpdate()).toBeUndefined();
    expect(removed("creator-media")).toEqual([DEST]);
    expect(files.has(`creator-media/${DEST}`)).toBe(false);
    expect(removed("normalize-staging")).toEqual([STAGED]);
    expect(claimDeleted()).toBe(true);
  });

  it("refuses a file that isn't an MP4, or of an implausible size, before or after the copy", async () => {
    files.set(`normalize-staging/${STAGED}`, {
      bytes: new TextEncoder().encode("<svg>" + "x".repeat(60_000) + "</svg>"),
      mimetype: "video/mp4",
    });
    await refusal(accept());
    expect(postUpdate()).toBeUndefined();
    expect(removed("creator-media")).toEqual([DEST]);

    storageOps.length = 0;
    files.set(`normalize-staging/${STAGED}`, {
      bytes: mp4(15_000, { mdatBytes: 900_000 }),
      mimetype: "video/mp4",
    });
    await refusal(accept()); // over 2 x the original's 400 kB
    expect(storageOps.some((o) => o.op === "copy")).toBe(false);

    files.set(`normalize-staging/${STAGED}`, {
      bytes: mp4(15_000, { mdatBytes: 300_000 }),
      mimetype: "video/quicktime",
    });
    await refusal(accept());
    expect(postUpdate()).toBeUndefined();
  });

  it("an expired claim, or one made before 0027 (no source length), is refused and cleared", async () => {
    claim!.expires_at = new Date(NOW - 1000).toISOString();
    expect((await refusal(accept())).message).toBe(NORMALIZE_WORDS.noClaim);
    expect(removed("normalize-staging")).toEqual([STAGED]);
    claim!.expires_at = new Date(NOW + 60_000).toISOString();
    claim!.source_duration_ms = null;
    await refusal(accept());
    expect(postUpdate()).toBeUndefined();
  });

  it("a booked post, or one already normalised, is skipped without a copy", async () => {
    bookings = [{ post_id: POST }];
    expect(await accept()).toEqual({ ok: true, skipped: true });
    bookings = [];
    post!.video_normalized = true;
    expect(await accept()).toEqual({ ok: true, skipped: true });
    expect(storageOps.some((o) => o.op === "copy")).toBe(false);
    expect(postUpdate()).toBeUndefined();
  });

  it("if the owner's own normaliser finished first, the copy goes and the post is left as it is", async () => {
    updateMatches = false;
    expect(await accept()).toEqual({ ok: true, skipped: true });
    expect(removed("creator-media")).toEqual([DEST]);
  });

  it("the length tolerance is 1 s, or 3 % of a long video", () => {
    expect(durationMatches(15_000, 15_999)).toBe(true);
    expect(durationMatches(15_000, 16_100)).toBe(false);
    expect(durationMatches(600_000, 617_000)).toBe(true);
    expect(durationMatches(600_000, 619_000)).toBe(false);
  });
});

describe("what plays, not what the file says (attack review ATK-M1)", () => {
  const stage = (tracks: Track[], ms = 15_000) =>
    files.set(`normalize-staging/${STAGED}`, {
      bytes: mp4(ms, { mdatBytes: 300_000, tracks }),
      mimetype: "video/mp4",
    });
  async function refused(tracks: Track[]) {
    stage(tracks);
    storageOps.length = 0;
    calls.length = 0;
    const e = await refusal(accept());
    expect(e).toMatchObject({ message: NORMALIZE_WORDS.rejected, code: "refused" });
    expect(postUpdate()).toBeUndefined();
    expect(removed("creator-media")).toEqual([DEST]);
    expect(files.has(`creator-media/${DEST}`)).toBe(false);
  }

  it("a 3-second clip whose header says 15 s is refused (its pictures last 3 s)", async () => {
    await refused([
      { kind: "vide", ms: 3_000 },
      { kind: "soun", ms: 3_000 },
    ]);
    expect(holds.get(POST)?.refusals).toBe(1);
  });

  it("a 60-second clip whose header says 15 s is refused", async () => {
    await refused([{ kind: "vide", ms: 60_000 }]);
  });

  it("a file with no pictures at all (only a header around anything) is refused", async () => {
    await refused([]);
    await refused([{ kind: "soun", ms: 15_000 }]);
  });

  it("samples that last another length than the track says, a second video, or another kind of track: refused", async () => {
    await refused([{ kind: "vide", ms: 15_000, samplesMs: 60_000 }]);
    await refused([
      { kind: "vide", ms: 15_000 },
      { kind: "vide", ms: 15_000 },
    ]);
    await refused([
      { kind: "vide", ms: 15_000 },
      { kind: "text", ms: 15_000 },
    ]);
    await refused([
      { kind: "vide", ms: 15_000 },
      { kind: "soun", ms: 60_000 },
    ]);
  });

  it("an honest re-encode passes: with or without sound, sound a little shorter than the pictures", async () => {
    stage([{ kind: "vide", ms: 15_040 }]);
    expect(await accept()).toEqual({ ok: true });
    stage([
      { kind: "vide", ms: 15_000 },
      { kind: "soun", ms: 10_000 },
    ]);
    expect(await accept()).toEqual({ ok: true });
  });
});

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const callIndex = (tableName: string, op: string) =>
  calls.findIndex((c) => c.table === tableName && c.ops.some(([o]) => o === op));

describe("a refused re-encode is not offered again straight away (review R1)", () => {
  const stageOtherLength = () =>
    files.set(`normalize-staging/${STAGED}`, {
      bytes: mp4(42_000, { mdatBytes: 300_000 }),
      mimetype: "video/mp4",
    });

  it("the post is held before its claim goes: an hour, then a day, then 30 days", async () => {
    stageOtherLength();
    await refusal(accept());
    expect(holds.get(POST)).toMatchObject({
      reason: "refused",
      refusals: 1,
      hold_until: iso(NOW + HOUR),
    });
    // Held first, released after: no poll can find the post with neither a claim nor a hold.
    const held = callIndex("video_normalization_holds", "upsert");
    expect(held).toBeGreaterThanOrEqual(0);
    expect(held).toBeLessThan(callIndex("video_normalization_claims", "delete"));

    stageOtherLength();
    await refusal(accept());
    expect(holds.get(POST)).toMatchObject({ refusals: 2, hold_until: iso(NOW + 24 * HOUR) });
    stageOtherLength();
    await refusal(accept());
    expect(holds.get(POST)).toMatchObject({ refusals: 3, hold_until: iso(NOW + 30 * 24 * HOUR) });
    expect([1, 2, 3, 9].map(refusalHoldMs)).toEqual([HOUR, 24 * HOUR, 720 * HOUR, 720 * HOUR]);
  });

  it("every check on the file holds the post: not an MP4, an implausible size, a copy that isn't a video", async () => {
    files.set(`normalize-staging/${STAGED}`, {
      bytes: mp4(15_000, { mdatBytes: 300_000 }),
      mimetype: "video/quicktime",
    });
    await refusal(accept());
    expect(holds.get(POST)?.refusals).toBe(1);
    files.set(`normalize-staging/${STAGED}`, {
      bytes: mp4(15_000, { mdatBytes: 900_000 }),
      mimetype: "video/mp4",
    });
    await refusal(accept());
    expect(holds.get(POST)?.refusals).toBe(2);
    files.set(`normalize-staging/${STAGED}`, {
      bytes: new TextEncoder().encode("<svg>" + "x".repeat(60_000) + "</svg>"),
      mimetype: "video/mp4",
    });
    await refusal(accept());
    expect(holds.get(POST)?.refusals).toBe(3);
  });

  it("a refusal that isn't about the file holds nothing: nothing staged, a claim from before 0027, an expired claim", async () => {
    files.clear();
    await refusal(accept());
    claim!.source_duration_ms = null;
    await refusal(accept());
    claim!.source_duration_ms = 15_000;
    claim!.expires_at = iso(NOW - 1000);
    await refusal(accept());
    expect(holds.size).toBe(0);
  });

  it("an accepted re-encode holds nothing", async () => {
    expect(await accept()).toEqual({ ok: true });
    expect(holds.size).toBe(0);
  });
});

describe("the queue: held posts are left out, and what can't be taken is held (review R1)", () => {
  const P = (n: number) => `00000000-0000-4000-8000-00000000020${n}`;
  /** Keeps the candidates' order (the pick among the oldest is random; see the ATK-L1 tests). */
  const keepOrder = () => 0.999_999;
  const claimNext = (random: () => number = keepOrder) =>
    claimNextCommunityVideo(admin as never, HELPER, { fetchImpl, now: NOW, random });

  beforeEach(() => {
    claim = null;
    bookings = [];
  });

  it("an original whose length can't be read is held for 6 hours, so the oldest can't block the newer ones", async () => {
    candidates = [
      { id: P(1), media_url: `${OWNER}/1.mp4`, creator_id: OWNER, duration_ms: null },
      { id: P(2), media_url: `${OWNER}/2.mp4`, creator_id: OWNER, duration_ms: null },
    ];
    files.set(`creator-media/${OWNER}/1.mp4`, {
      bytes: new TextEncoder().encode("<html>" + "x".repeat(5000) + "</html>"),
      mimetype: "video/mp4",
    });
    files.set(`creator-media/${OWNER}/2.mp4`, { bytes: mp4(20_000), mimetype: "video/mp4" });
    const got = await claimNext();
    expect(got.post?.id).toBe(P(2));
    expect(holds.get(P(1))).toMatchObject({
      reason: "unreadable",
      refusals: 0,
      hold_until: iso(NOW + HOLD_MS.unreadable),
    });
    expect(HOLD_MS.unreadable).toBe(6 * HOUR);
    expect(insertedClaims).toHaveLength(1);
    expect(insertedClaims[0]).toMatchObject({ post_id: P(2), source_duration_ms: 20_000 });
    expect(got.post?.staging_path).toBe(`${HELPER}/${P(2)}/${NEW_TOKEN}.mp4`);
  });

  it("a held post is left out of the query, so the next one is offered", async () => {
    candidates = [
      { id: P(1), media_url: `${OWNER}/1.mp4`, creator_id: OWNER, duration_ms: 15_000 },
      { id: P(2), media_url: `${OWNER}/2.mp4`, creator_id: OWNER, duration_ms: 20_000 },
    ];
    holds.set(P(1), { post_id: P(1), reason: "refused", refusals: 1, hold_until: iso(NOW + HOUR) });
    expect((await claimNext()).post?.id).toBe(P(2));
    // Once the hold has passed, the post is offered again.
    holds.set(P(1), { post_id: P(1), reason: "refused", refusals: 1, hold_until: iso(NOW - 1) });
    expect((await claimNext()).post?.id).toBe(P(1));
  });

  it("a booked post, or an original stored elsewhere, is held for 7 days instead of being skipped on every poll", async () => {
    candidates = [
      { id: P(1), media_url: `${OWNER}/1.mp4`, creator_id: OWNER, duration_ms: 15_000 },
      {
        id: P(2),
        media_url: "https://elsewhere.invalid/2.mp4",
        creator_id: OWNER,
        duration_ms: 15_000,
      },
    ];
    bookings = [{ post_id: P(1) }];
    expect((await claimNext()).post).toBeNull();
    expect(holds.get(P(1))).toMatchObject({
      reason: "ineligible",
      hold_until: iso(NOW + HOLD_MS.ineligible),
    });
    expect(holds.get(P(2))?.reason).toBe("ineligible");
    expect(HOLD_MS.ineligible).toBe(7 * 24 * HOUR);
    expect(insertedClaims).toHaveLength(0);
  });

  it("holding never shortens a longer hold or forgets the refusals", async () => {
    holds.set(P(1), {
      post_id: P(1),
      reason: "refused",
      refusals: 3,
      hold_until: iso(NOW - 1),
    });
    candidates = [{ id: P(1), media_url: `${OWNER}/1.mp4`, creator_id: OWNER, duration_ms: null }];
    expect((await claimNext()).post).toBeNull();
    expect(holds.get(P(1))).toMatchObject({ refusals: 3, reason: "unreadable" });
    // A 30-day refusal hold stays 30 days when the queue later finds the length unreadable.
    holds.set(P(1), {
      post_id: P(1),
      reason: "refused",
      refusals: 3,
      hold_until: iso(NOW + 720 * HOUR),
    });
    await holdPost(admin as never, P(1), "unreadable", NOW);
    expect(holds.get(P(1))).toMatchObject({ refusals: 3, hold_until: iso(NOW + 720 * HOUR) });
  });
});

describe("one helper can't take the whole queue (attack review ATK-L1)", () => {
  const P = (n: number) => `00000000-0000-4000-8000-00000000030${n}`;
  const claimNext = (random: () => number = () => 0.999_999) =>
    claimNextCommunityVideo(admin as never, HELPER, { fetchImpl, now: NOW, random });

  beforeEach(() => {
    bookings = [];
    candidates = [1, 2, 3].map((n) => ({
      id: P(n),
      media_url: `${OWNER}/${n}.mp4`,
      creator_id: OWNER,
      duration_ms: 15_000,
    }));
  });

  it("a helper who holds a live claim gets nothing more until it is submitted, skipped or expired", async () => {
    claim = {
      post_id: P(9),
      claimed_by: HELPER,
      claim_token: TOKEN,
      expires_at: iso(NOW + 5 * 60_000),
      source_size: 400_000,
      source_duration_ms: 15_000,
    };
    expect((await claimNext()).post).toBeNull();
    expect(insertedClaims).toHaveLength(0);
    // Someone else's live claim doesn't stop this helper.
    claim = { ...claim, claimed_by: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" };
    expect((await claimNext()).post?.id).toBe(P(1));
  });

  it("the pick among the oldest is random, so walking the queue doesn't lead to a chosen post", async () => {
    claim = null;
    expect((await claimNext(() => 0.999_999)).post?.id).toBe(P(1));
    // Fisher-Yates with every draw 0 moves the first candidate to the end: [P2, P3, P1].
    expect((await claimNext(() => 0)).post?.id).toBe(P(2));
  });

  it("skipping a claimed video holds it for a while and never marks it done, so its owner's normaliser still takes it", async () => {
    claim = {
      post_id: POST,
      claimed_by: HELPER,
      claim_token: TOKEN,
      expires_at: iso(NOW + 5 * 60_000),
      source_size: 400_000,
      source_duration_ms: 15_000,
    };
    expect(await skipCommunityVideo(admin as never, HELPER, POST, TOKEN, NOW)).toEqual({
      ok: true,
    });
    expect(postUpdate()).toBeUndefined();
    expect(holds.get(POST)).toMatchObject({
      reason: "refused",
      refusals: 1,
      hold_until: iso(NOW + HOUR),
    });
    expect(removed("normalize-staging")).toEqual([STAGED]);
    expect(claimDeleted()).toBe(true);
  });

  it("the skip server function goes through skipCommunityVideo and never marks a video done", async () => {
    const src = await import("node:fs").then((fs) =>
      fs.readFileSync(new URL("../../src/lib/posts.functions.ts", import.meta.url), "utf8"),
    );
    const start = src.indexOf("export const markCommunityVideoUnprocessable");
    const block = src.slice(start, src.indexOf("export const", start + 1));
    expect(block).toContain("skipCommunityVideo(");
    expect(block).not.toMatch(/video_normalized/);
  });

  it("skipping someone else's claim, or an expired one, holds nothing", async () => {
    claim = {
      post_id: POST,
      claimed_by: HELPER,
      claim_token: TOKEN,
      expires_at: iso(NOW + 5 * 60_000),
      source_size: 400_000,
      source_duration_ms: 15_000,
    };
    const other = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    expect((await refusal(skipCommunityVideo(admin as never, other, POST, TOKEN, NOW))).code).toBe(
      "not_found",
    );
    expect(claimDeleted()).toBe(false);
    claim.expires_at = iso(NOW - 1000);
    expect((await refusal(skipCommunityVideo(admin as never, HELPER, POST, TOKEN, NOW))).code).toBe(
      "not_found",
    );
    expect(holds.size).toBe(0);
    expect(postUpdate()).toBeUndefined();
  });
});

describe("submitCommunityNormalizedMedia", () => {
  it("takes no path from the browser: an old client's trailer_url is ignored, the claim's staging is read", async () => {
    vi.resetModules();
    vi.doMock("@tanstack/react-start", () => ({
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
    vi.doMock("@tanstack/react-start/server", () => ({ getCookie: () => undefined }));
    vi.doMock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
    vi.doMock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
    const seen: unknown[] = [];
    vi.doMock("@/lib/community-normalize.server", async (orig) => ({
      ...(await orig<typeof import("../../src/lib/community-normalize.server")>()),
      assertCommunityHelper: async () => {},
      acceptCommunityNormalized: async (...args: unknown[]) => {
        seen.push(args.slice(1));
        return { ok: true };
      },
    }));
    const { submitCommunityNormalizedMedia } = await import("../../src/lib/posts.functions");
    await (submitCommunityNormalizedMedia as unknown as (a: unknown) => Promise<unknown>)({
      data: { post_id: POST, claim_token: TOKEN, trailer_url: `${HELPER}/1700000000000-norm.mp4` },
      context: { supabase: {}, userId: HELPER },
    });
    expect(seen).toEqual([[HELPER, POST, TOKEN]]);
  });

  it("an old tab (it asks with nothing) gets no claim: it would upload into its own folder, which nobody reads (review R2)", async () => {
    vi.resetModules();
    vi.doMock("@tanstack/react-start", () => ({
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
    vi.doMock("@tanstack/react-start/server", () => ({ getCookie: () => undefined }));
    vi.doMock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
    vi.doMock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: admin }));
    const asked: string[] = [];
    vi.doMock("@/lib/community-normalize.server", async (orig) => ({
      ...(await orig<typeof import("../../src/lib/community-normalize.server")>()),
      claimNextCommunityVideo: async (_admin: unknown, helper: string) => {
        asked.push(helper);
        return { post: { id: POST } };
      },
    }));
    const { nextCommunityVideoToNormalize } = await import("../../src/lib/posts.functions");
    const premium = {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: { is_premium: true } }) }),
        }),
      }),
    };
    const next = nextCommunityVideoToNormalize as unknown as (a: unknown) => Promise<{
      post: unknown;
    }>;
    const context = { supabase: premium, userId: HELPER };
    expect((await next({ context })).post).toBeNull();
    expect((await next({ data: {}, context })).post).toBeNull();
    expect(asked).toEqual([]);
    expect((await next({ data: { staging: true }, context })).post).toEqual({ id: POST });
    expect(asked).toEqual([HELPER]);
    const worker = await import("node:fs").then((fs) =>
      fs.readFileSync(
        new URL("../../src/components/VideoNormalizerWorker.tsx", import.meta.url),
        "utf8",
      ),
    );
    expect(worker).toContain("nextCommunityFn({ data: { staging: true } })");
  });
});
