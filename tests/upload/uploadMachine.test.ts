// The upload job (spec 2.4, 5.1 to 5.10): the pure reducer, and the manager driving it against a
// fake transport, fake server calls, a fake network and a fake clock.
import { describe, expect, it, vi } from "vitest";
import type { Draft } from "../../src/components/create/types";
import { readTracked } from "../../src/lib/analytics/track";
import { PhotoBlackError } from "../../src/lib/create/blackGuard";
import { postedShape, type NewPostInput } from "../../src/lib/create/postFields";
import { VideoEditError } from "../../src/lib/create/videoEdit";
import { rowSubtitle } from "../../src/lib/upload/labels";
import type { DeliverableCheck, DeliverablePayload } from "../../src/lib/upload/deliver";
import { UploadError, failureCopy } from "../../src/lib/upload/errors";
import {
  JOBS_KEY,
  SIGN_OUT_WAIT_MS,
  STEP_END_WAIT_MS,
  createUploadManager,
  liveQueryKeys,
  storagePath,
  type EnqueueInput,
  type UploadDeps,
  type UploadEvent,
} from "../../src/lib/upload/manager";
import type { NetEnv } from "../../src/lib/upload/netPolicy";
import type { PutRequest } from "../../src/lib/upload/transportXhr";
import {
  RETRY_DELAYS_MS,
  canCancel,
  computePct,
  estimateEta,
  newJob,
  reduceJob,
  restoreJob,
  shouldNotify,
  summarize,
  type Job,
  type JobEvent,
} from "../../src/lib/upload/uploadMachine";
import { collab, draft, photo, video } from "../create/fixtures";

// ---------- the reducer ----------

function job(over: Partial<Job> = {}, d: Draft = draft()): Job {
  return {
    ...newJob({
      id: "j1",
      ownerId: "user-1",
      draft: d,
      thumbUrl: null,
      wasFirstPost: false,
      creatorName: "Amina",
      now: 0,
    }),
    ...over,
  };
}

const reduce = (j: Job, ...events: JobEvent[]) => events.reduce(reduceJob, j);

describe("the job reducer", () => {
  const uploading = reduce(
    job(),
    { type: "START" },
    { type: "CHECKED" },
    { type: "PREPARED", totalBytes: 1000, count: 1 },
  );

  it("walks queued → checking → preparing → uploading → validating → creating → live", () => {
    const live = reduce(
      uploading,
      { type: "FILE_DONE", index: 0, path: "u/1-a-cover.jpg", role: "cover" },
      { type: "UPLOADED" },
      { type: "VALIDATED" },
      { type: "CREATED", at: 5, title: "t", caption: "c" },
    );
    expect(live).toMatchObject({ status: "live", displayPct: 100, liveAt: 5 });
    expect(live.paths).toEqual({ cover: "u/1-a-cover.jpg", slides: ["u/1-a-cover.jpg"] });
  });

  it("a collab goes through delivering; two failed tries more make it live_unsent", () => {
    const c = reduce(
      job({}, draft({ collab: collab() })),
      { type: "START" },
      { type: "CHECKED" },
      { type: "PREPARED", totalBytes: 10, count: 1 },
      { type: "UPLOADED" },
      { type: "VALIDATED" },
      { type: "CREATED", at: 1, title: "t", caption: "c" },
    );
    expect(c.status).toBe("delivering");
    // createPost's answer said whether it wrote the booking: JustPosted's label follows it.
    expect(c.post).toEqual({ title: "t", caption: "c", booked: false });
    const unsent = reduceJob(c, { type: "DELIVER_FAILED", at: 2 });
    expect(unsent).toMatchObject({ status: "live_unsent", error: { code: "relay" } });
    expect(reduceJob(unsent, { type: "SEND_AGAIN" }).status).toBe("delivering");
  });

  it("progress never goes backwards, whatever the bytes say", () => {
    const half = reduceJob(uploading, { type: "PROGRESS", sentBytes: 500 });
    expect(half.displayPct).toBeCloseTo(5 + 87 * 0.5);
    // A retried file starts again from 0; the bar and the MB figure hold until real progress
    // passes them.
    const restarted = reduceJob(half, { type: "PROGRESS", sentBytes: 100 });
    expect(restarted.sentBytes).toBe(500);
    expect(restarted.displayPct).toBe(half.displayPct);
    const past = reduceJob(restarted, { type: "PROGRESS", sentBytes: 600 });
    expect(past.sentBytes).toBe(600);
    expect(past.displayPct).toBeGreaterThan(half.displayPct);
    const reconnecting = reduceJob(half, { type: "NET_ERROR", offline: false });
    expect(reconnecting.displayPct).toBe(half.displayPct);
  });

  it("stage weights: checking 0-2, preparing 2-5, uploading 5-92, validating 92, creating 96", () => {
    expect(computePct(job({ status: "checking" }))).toBe(1);
    expect(computePct(job({ status: "preparing", preparing: { index: 1, count: 2 } }))).toBe(3.5);
    expect(computePct(job({ status: "uploading", sentBytes: 0, totalBytes: 10 }))).toBe(5);
    expect(computePct(job({ status: "uploading", sentBytes: 10, totalBytes: 10 }))).toBe(92);
    expect(computePct(job({ status: "validating" }))).toBe(92);
    expect(computePct(job({ status: "creating" }))).toBe(96);
    expect(computePct(job({ status: "delivering" }))).toBe(99);
  });

  it("three automatic retries, then paused; Retry or a wake resumes with a fresh count", () => {
    let j = uploading;
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      j = reduceJob(j, { type: "NET_ERROR", offline: false });
      seen.push(j.status);
      if (j.status === "reconnecting") j = reduceJob(j, { type: "RESUME" });
    }
    expect(seen).toEqual(["reconnecting", "reconnecting", "reconnecting", "paused"]);
    expect(reduceJob(j, { type: "RETRY" })).toMatchObject({ status: "uploading", attempts: 0 });
    expect(reduceJob(j, { type: "RESUME" })).toMatchObject({ status: "uploading", attempts: 0 });
  });

  it("offline goes to waiting_network and back to where it was", () => {
    const creating = { ...uploading, status: "creating" as const };
    const waiting = reduceJob(creating, { type: "NET_ERROR", offline: true });
    expect(waiting).toMatchObject({ status: "waiting_network", resume: "creating" });
    expect(reduceJob(waiting, { type: "RESUME" }).status).toBe("creating");
  });

  it("Wi-Fi only waits on mobile data; Use data or turning it off goes on", () => {
    const waiting = reduceJob(uploading, { type: "WIFI_WAIT" });
    expect(waiting.status).toBe("waiting_wifi");
    expect(reduceJob(waiting, { type: "ALLOW_DATA" })).toMatchObject({
      status: "uploading",
      wifiOnly: false,
    });
    expect(reduceJob(waiting, { type: "SET_WIFI_ONLY", on: false }).status).toBe("uploading");
  });

  it("fatal codes fail; Retry brings back only the retryable ones", () => {
    const tooLarge = reduceJob(uploading, { type: "FAIL", code: "too_large" });
    expect(tooLarge).toMatchObject({
      status: "failed",
      error: { code: "too_large", retryable: false },
    });
    expect(reduceJob(tooLarge, { type: "RETRY" })).toBe(tooLarge);
    const unknown = reduceJob(uploading, { type: "FAIL", code: "unknown" });
    expect(reduceJob(unknown, { type: "RETRY" })).toMatchObject({ status: "queued", error: null });
  });

  it("Stop works until the post is being created, never after", () => {
    expect(reduceJob(uploading, { type: "CANCEL" }).status).toBe("cancelled");
    const creating = reduce({ ...uploading, status: "validating" }, { type: "VALIDATED" });
    expect(creating).toMatchObject({ status: "creating", createSent: true });
    expect(reduceJob(creating, { type: "CANCEL" })).toBe(creating);
    const delivering = { ...uploading, status: "delivering" as const };
    expect(reduceJob(delivering, { type: "CANCEL" })).toBe(delivering);
    // Waiting to send createPost again: the post may be live, so no Stop either.
    const paused = { ...creating, status: "paused" as const, resume: "creating" as const };
    expect(canCancel(paused)).toBe(false);
    expect(reduceJob(paused, { type: "CANCEL" })).toBe(paused);
    // A failed job can always be discarded (the manager asks the server first).
    expect(canCancel({ ...creating, status: "failed" })).toBe(true);
  });

  it("time left shows after 5 s of uploading", () => {
    const base = { startedAt: 0, startBytes: 0, totalBytes: 10_000_000 };
    expect(estimateEta({ ...base, now: 4000, sentBytes: 1_000_000 })).toBeNull();
    expect(estimateEta({ ...base, now: 10_000, sentBytes: 1_000_000 })).toBe(90);
  });

  it("updates are throttled to 4 a second for progress, never for a new status", () => {
    const a = reduceJob(uploading, { type: "PROGRESS", sentBytes: 10 });
    const b = reduceJob(a, { type: "PROGRESS", sentBytes: 20 });
    expect(shouldNotify(a, b, 1000, 1100)).toBe(false);
    expect(shouldNotify(a, b, 1000, 1250)).toBe(true);
    const failed = reduceJob(a, { type: "FAIL", code: "unknown" });
    expect(shouldNotify(a, failed, 1000, 1001)).toBe(true);
  });

  it("after the app was closed: working jobs come back failed (killed), live posts not sent keep Send again", () => {
    const killed = restoreJob(summarize(uploading));
    expect(killed).toMatchObject({ status: "failed", error: { code: "killed" }, draft: null });
    const sending = {
      ...uploading,
      status: "delivering" as const,
      post: { title: "t", caption: "" },
    };
    expect(restoreJob(summarize(sending))).toMatchObject({ status: "live_unsent" });
    expect(restoreJob(summarize({ ...uploading, status: "live" }))).toBeNull();
    const big = reduceJob(uploading, { type: "FAIL", code: "too_large" });
    expect(restoreJob(summarize(big))).toMatchObject({ error: { code: "too_large" } });
    const net = reduceJob(uploading, { type: "FAIL", code: "network" });
    expect(restoreJob(summarize(net))).toMatchObject({ error: { code: "killed" } });
  });

  it("storage paths keep today's shape and never look like a normalised trailer", () => {
    const path = storagePath("u1", "media", "mp4", 1700000000000, "ab12c");
    expect(path).toBe("u1/1700000000000-ab12c-media.mp4");
    expect(path).not.toMatch(/-norm\.mp4$/);
  });
});

// ---------- the manager, with fakes ----------

type Behaviour = "ok" | "net" | number | ((req: PutRequest) => Promise<void>);

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    m,
  };
}

function harness() {
  let now = 1_000_000;
  let seq = 0;
  const puts: PutRequest[] = [];
  const putScript: Behaviour[] = [];
  const created: NewPostInput[] = [];
  const createScript: Array<"ok" | "lost" | "dup" | "booked" | Error> = [];
  const published: DeliverablePayload[] = [];
  const publishScript: Array<"ok" | "fail"> = [];
  const checks: string[] = [];
  let check: DeliverableCheck = { ok: true };
  /** What findPost answers: the post, none, or no answer at all. */
  let found: { title: string; caption: string } | null | "error" = null;
  const lookedUp: string[] = [];
  const validated: string[] = [];
  const removed: string[] = [];
  const sleeps: number[] = [];
  const compressed: string[] = [];
  const ratios: number[] = [];
  /** Each placeholder cover asked for: the creator's name and the clip's size. */
  const placeholders: Array<[string, { width: number; height: number } | null | undefined]> = [];
  const timers: Array<{ fn: () => void; at: number; done: boolean }> = [];
  const storage = memoryStorage();
  let online = true;
  let type: string | undefined = "wifi";
  const waiters = {
    network: [] as Array<() => void>,
    wifi: [] as Array<() => void>,
    wake: [] as Array<() => void>,
  };
  const connListeners = new Set<() => void>();
  /** Who is signed in now, and the manager's sign-in and sign-out listeners. */
  let uid: string | null = "user-1";
  const signedIn = new Set<(userId: string) => void>();
  const signedOut = new Set<() => void>();

  const waitOn = (list: Array<() => void>, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      list.push(resolve);
    });

  const net: NetEnv = {
    online: () => online,
    connectionType: () => type,
    waitForNetwork: (s) => waitOn(waiters.network, s),
    waitForWifi: (s) => waitOn(waiters.wifi, s),
    waitForWake: (s) => waitOn(waiters.wake, s),
    onConnectionChange(cb) {
      connListeners.add(cb);
      return () => connListeners.delete(cb);
    },
  };

  const deps: UploadDeps = {
    userId: async () => uid,
    transport: {
      async put(req) {
        puts.push(req);
        const b = putScript.shift() ?? "ok";
        if (typeof b === "function") return b(req);
        if (b === "net") throw Object.assign(new Error("Network error"), { name: "NetworkError" });
        if (typeof b === "number") throw Object.assign(new Error(`status ${b}`), { status: b });
        req.onProgress(Math.floor(req.blob.size / 2));
        req.onProgress(req.blob.size);
      },
    },
    async checkDeliverable(id) {
      checks.push(id);
      return check;
    },
    async validate(path) {
      validated.push(path);
      return { contentType: "x" };
    },
    async createPost(input) {
      created.push(input);
      const b = createScript.shift() ?? "ok";
      if (b instanceof Error) throw b;
      // A lost answer: the server made the post, the phone never heard.
      if (b === "lost") throw new TypeError("Failed to fetch");
      if (b === "booked") {
        return {
          id: input.id,
          booked: { campaignCode: "SS-1", brandName: "B", brandUsername: null },
        };
      }
      return b === "dup" ? { id: input.id, duplicate: true } : { id: input.id };
    },
    async findPost(postId) {
      lookedUp.push(postId);
      if (found === "error") throw new TypeError("Failed to fetch");
      return found;
    },
    async publishDeliverable(payload) {
      published.push(payload);
      if ((publishScript.shift() ?? "ok") === "fail") throw new Error("relay down");
      return { ok: true };
    },
    publicUrl: (p) => `https://cdn.test/${p}`,
    async remove(paths) {
      removed.push(...paths);
    },
    async compressPhoto(file, _crop, ratio) {
      compressed.push((file as File).name);
      ratios.push(ratio);
      return {
        blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }),
        width: 1440,
        height: Math.round(1440 / ratio),
      };
    },
    placeholderCover: async (name, clip) => {
      placeholders.push([name, clip]);
      return new Blob([new Uint8Array(300)], { type: "image/jpeg" });
    },
    net,
    clock: {
      now: () => now,
      async sleep(ms, signal) {
        sleeps.push(ms);
        if (signal.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
      },
      later(fn, ms) {
        const t = { fn, at: now + ms, done: false };
        timers.push(t);
        return () => {
          t.done = true;
        };
      },
    },
    storage,
    wakeLock: null,
    urls: { create: () => "blob:thumb", revoke: () => {} },
    // A new name for every attempt, as Math.random gives.
    random: () => String(seq++).padStart(5, "0"),
    onSignedIn(cb) {
      signedIn.add(cb);
      return () => signedIn.delete(cb);
    },
    onSignedOut(cb) {
      signedOut.add(cb);
      return () => signedOut.delete(cb);
    },
  };
  const inner = createUploadManager(deps);
  // Every post here is user-1's unless a test says otherwise.
  const manager = {
    ...inner,
    enqueue: (input: Omit<EnqueueInput, "ownerId"> & { ownerId?: string }) =>
      inner.enqueue({ ownerId: "user-1", ...input }),
  };
  const events: UploadEvent[] = [];
  manager.onEvent((e) => events.push(e));

  return {
    manager,
    deps,
    puts,
    putScript,
    created,
    createScript,
    published,
    publishScript,
    checks,
    setCheck: (c: DeliverableCheck) => (check = c),
    setFound: (f: typeof found) => (found = f),
    lookedUp,
    validated,
    removed,
    sleeps,
    compressed,
    ratios,
    placeholders,
    storage,
    events,
    setOnline: (v: boolean) => (online = v),
    /** The session changes with no event (another tab, before its event arrives here). */
    setUser: (u: string | null) => (uid = u),
    /** Supabase's SIGNED_IN for `u`. */
    signIn(u: string) {
      uid = u;
      signedIn.forEach((cb) => cb(u));
    },
    /** Supabase's SIGNED_OUT: the session is already gone. */
    signOut() {
      uid = null;
      signedOut.forEach((cb) => cb());
    },
    setType: (t: string | undefined) => {
      type = t;
      connListeners.forEach((l) => l());
    },
    release(kind: keyof typeof waiters) {
      waiters[kind].splice(0).forEach((r) => r());
    },
    waiting: (kind: keyof typeof waiters) => waiters[kind].length,
    advance(ms: number) {
      now += ms;
      for (const t of timers) {
        if (!t.done && t.at <= now) {
          t.done = true;
          t.fn();
        }
      }
    },
  };
}

/** Lets the manager's promises run until `pred` holds. */
async function until(pred: () => boolean, what = "condition") {
  for (let i = 0; i < 500; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error(`timed out waiting for ${what}`);
}

const reelDraft = (over: Partial<Draft> = {}) =>
  draft({
    kind: "Reel",
    media: [video({ key: "v", bytes: 4096 })],
    coverBlob: new Blob([new Uint8Array(200)], { type: "image/jpeg" }),
    caption: "Sunday market",
    ...over,
  });

describe("the upload manager", () => {
  it("posts a reel: cover then media, validated, created with the draft's id, live", async () => {
    const h = harness();
    const d = reelDraft();
    const id = h.manager.enqueue({ draft: d, wasFirstPost: false, creatorName: "Amina" });
    await until(() => h.manager.getJob(id)?.status === "live", "live");
    expect(h.puts.map((p) => [p.path, p.contentType])).toEqual([
      ["user-1/1000000-00000-cover.jpg", "image/jpeg"],
      ["user-1/1000000-00001-media.mp4", "video/mp4"],
    ]);
    expect(h.validated).toEqual(h.puts.map((p) => p.path));
    expect(h.created).toHaveLength(1);
    expect(h.created[0]).toMatchObject({
      id: d.id,
      type: "Reel",
      cover_url: h.puts[0].path,
      media_url: h.puts[1].path,
      trailer_url: h.puts[1].path,
      video_normalized: false,
      title: "Sunday market",
    });
    expect(h.checks).toEqual([]);
    expect(h.events.map((e) => e.type)).toEqual(["live"]);
    expect(h.manager.getJob(id)?.displayPct).toBe(100);
  });

  it("a video with no captured cover gets the placeholder JPEG, never the .mp4", async () => {
    const h = harness();
    const id = h.manager.enqueue({
      draft: reelDraft({ coverBlob: null }),
      wasFirstPost: false,
      creatorName: "Amina",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(h.created[0].cover_url).toMatch(/-cover\.jpg$/);
    expect(h.puts[0].blob.size).toBe(300);
    // Drawn at the clip's shape, so a Home card's first box (from the poster) is the clip's.
    expect(h.placeholders).toEqual([["Amina", { width: 1080, height: 1920 }]]);
  });

  it("a wide clip's placeholder is asked for at its own 16:9 shape; a captured cover needs none", async () => {
    const h = harness();
    const id = h.manager.enqueue({
      draft: reelDraft({
        coverBlob: null,
        media: [video({ key: "w", width: 1920, height: 1080 })],
      }),
      wasFirstPost: false,
      creatorName: "Amina",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(h.placeholders).toEqual([["Amina", { width: 1920, height: 1080 }]]);
    const g = harness();
    const id2 = g.manager.enqueue({
      draft: reelDraft(),
      wasFirstPost: false,
      creatorName: "Amina",
    });
    await until(() => g.manager.getJob(id2)?.status === "live");
    expect(g.placeholders).toEqual([]);
  });

  it("a carousel compresses each photo, sends them in order, GIFs as they are", async () => {
    const h = harness();
    const media = [
      photo({ key: "a", file: new File([new Uint8Array(9000)], "a.jpg") }),
      photo({
        key: "b",
        gif: true,
        mime: "image/gif",
        file: new File([new Uint8Array(700)], "b.gif"),
      }),
      photo({ key: "c", file: new File([new Uint8Array(9000)], "c.jpg") }),
    ];
    h.setType("cellular");
    const id = h.manager.enqueue({
      draft: draft({ media, caption: "" }),
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(h.compressed).toEqual(["a.jpg", "c.jpg"]);
    expect(h.puts.map((p) => p.contentType)).toEqual(["image/jpeg", "image/gif", "image/jpeg"]);
    expect(h.puts.map((p) => p.path.split("-").pop())).toEqual([
      "cover.jpg",
      "slide.gif",
      "slide.jpg",
    ]);
    expect(h.created[0]).toMatchObject({
      type: "Photo",
      title: "Photo by Amina Wanjiru",
      cover_url: h.puts[0].path,
      slides: h.puts.map((p) => p.path),
    });
  });

  it("fails a photo this phone prepares black as bad_file, and posts a known-black one as it is", async () => {
    const h = harness();
    const asked: Array<{ black?: boolean } | undefined> = [];
    h.deps.compressPhoto = async (_file, _crop, _ratio, opts) => {
      asked.push(opts);
      if (!opts?.black) throw new PhotoBlackError();
      return { blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }) };
    };
    const id = h.manager.enqueue({
      draft: draft({ media: [photo({ key: "a" })], caption: "" }),
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
    });
    await until(() => h.manager.getJob(id)?.status === "failed");
    expect(h.manager.getJob(id)?.error).toEqual({
      code: "bad_file",
      retryable: false,
      detail: "photoBlack",
    });
    // The creator saw the black preview and its note, and posted it anyway.
    const night = h.manager.enqueue({
      draft: draft({ media: [photo({ key: "n", black: true })], caption: "" }),
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
    });
    await until(() => h.manager.getJob(night)?.status === "live");
    expect(asked).toEqual([
      { black: false, rotation: 0, look: null },
      { black: true, rotation: 0, look: null },
    ]);
  });

  it("bakes the post's look and each photo's rotation into every JPEG, and leaves a GIF as it is", async () => {
    const log = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => log.get(k) ?? null,
      setItem: (k: string, v: string) => void log.set(k, v),
      removeItem: (k: string) => void log.delete(k),
    });
    const h = harness();
    const asked: Array<{ key: string; opts: unknown }> = [];
    h.deps.compressPhoto = async (file, _crop, _ratio, opts) => {
      asked.push({ key: (file as File).name, opts });
      return { blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }), filter: "cpu" };
    };
    const id = h.manager.enqueue({
      draft: draft({
        media: [
          photo({ key: "a", file: new File([new Uint8Array(9000)], "a.jpg"), rotation: 90 }),
          photo({
            key: "g",
            gif: true,
            mime: "image/gif",
            file: new File([new Uint8Array(9000)], "g.gif"),
          }),
          photo({ key: "c", file: new File([new Uint8Array(9000)], "c.jpg") }),
        ],
        edit: {
          look: "usiku",
          strength: 50,
          light: { brightness: 0, contrast: 12, saturation: 0, warmth: 0, fade: 0, vignette: 0 },
        },
        caption: "",
      }),
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    const look = {
      ops: [
        { fn: "contrast", v: 0.99 },
        { fn: "brightness", v: 0.965 },
        { fn: "saturate", v: 0.94 },
        { fn: "hue-rotate", v: -2 },
        { fn: "contrast", v: 1.03 },
      ],
      vignette: 0.2,
    };
    expect(asked).toEqual([
      { key: "a.jpg", opts: { black: false, rotation: 90, look } },
      { key: "c.jpg", opts: { black: false, rotation: 0, look } },
    ]);
    expect(readTracked().filter((e) => e.event === "bake_done")).toEqual([
      expect.objectContaining({ props: { kind: "photo", ms: expect.any(Number), path: "cpu" } }),
    ]);
    vi.unstubAllGlobals();
  });

  it("notes when the post went live, so the own-mode normaliser waits 10 minutes (create-v3 4)", async () => {
    const local = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => local.get(k) ?? null,
      setItem: (k: string, v: string) => void local.set(k, v),
      removeItem: (k: string) => void local.delete(k),
    });
    try {
      const h = harness();
      const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
      await until(() => h.manager.getJob(id)?.status === "live", "live");
      expect(Number(local.get("sokosauti.create.lastLive"))).toBe(h.deps.clock.now());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("bakes every photo of a carousel at photo 1's shape, and keeps the baked files for JustPosted", async () => {
    const h = harness();
    // Original: photo 1 is 3:2, photo 2 is 9:16. Both post at 3:2 (create-v3 1.4 item 3).
    const media = [
      photo({
        key: "a",
        width: 3000,
        height: 2000,
        file: new File([new Uint8Array(9000)], "a.jpg"),
      }),
      photo({
        key: "b",
        width: 1080,
        height: 1920,
        file: new File([new Uint8Array(9000)], "b.jpg"),
      }),
    ];
    const id = h.manager.enqueue({
      draft: draft({ media, aspect: "original", caption: "" }),
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(h.ratios).toHaveLength(2);
    expect(h.ratios[0]).toBeCloseTo(1.5);
    expect(h.ratios[1]).toBeCloseTo(1.5);
    expect(h.manager.getJob(id)?.local).toEqual({
      cover: "blob:thumb",
      slides: ["blob:thumb", "blob:thumb"],
      width: 1440,
      height: 960,
    });
  });

  it("on Wi-Fi a carousel sends two photos at a time and keeps the slides in order", async () => {
    const h = harness();
    const resolvers: Array<() => void> = [];
    let inFlight = 0;
    let most = 0;
    const slow = (req: PutRequest) =>
      new Promise<void>((resolve) => {
        inFlight++;
        most = Math.max(most, inFlight);
        resolvers.push(() => {
          inFlight--;
          req.onProgress(req.blob.size);
          resolve();
        });
      });
    h.putScript.push(slow, slow, slow, slow);
    const media = ["a", "b", "c", "d"].map((k) => photo({ key: k }));
    const id = h.manager.enqueue({
      draft: draft({ media }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => resolvers.length === 2, "two in flight");
    expect(h.manager.getJob(id)?.file).toEqual({ index: 0, count: 4 });
    // The second photo finishes first.
    resolvers[1]();
    await until(() => resolvers.length === 3, "third started");
    resolvers[0]();
    await until(() => resolvers.length === 4, "fourth started");
    resolvers[3]();
    resolvers[2]();
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(most).toBe(2);
    expect(h.created[0].slides).toEqual(h.manager.getJob(id)?.uploaded);
    expect(h.created[0].slides.map((p) => p.split("-").pop())).toEqual([
      "cover.jpg",
      "slide.jpg",
      "slide.jpg",
      "slide.jpg",
    ]);
  });

  it("a lost answer from createPost and the retry send the same id: one post", async () => {
    const h = harness();
    h.createScript.push("lost", "dup");
    const d = reelDraft();
    const id = h.manager.enqueue({ draft: d, wasFirstPost: false, creatorName: "Amina" });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(h.created.map((c) => c.id)).toEqual([d.id, d.id]);
    expect(h.sleeps).toEqual([RETRY_DELAYS_MS[0]]);
    // The files went up once.
    expect(h.puts).toHaveLength(2);
  });

  it("network errors retry after 2, 8 and 20 s, then pause; Retry finishes the same file", async () => {
    const h = harness();
    h.putScript.push("ok", "net", "net", 503, "net");
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "paused", "paused");
    expect(h.sleeps).toEqual([2000, 8000, 20000]);
    expect(h.events.map((e) => e.type)).toEqual(["paused"]);
    // The cover was sent once; the media was tried four times, each at a new path.
    expect(h.puts.filter((p) => p.path.endsWith("cover.jpg"))).toHaveLength(1);
    expect(h.manager.getJob(id)?.orphans).toHaveLength(4);
    h.manager.retry(id);
    await until(() => h.manager.getJob(id)?.status === "live", "live");
    expect(h.puts.filter((p) => p.path.endsWith("cover.jpg"))).toHaveLength(1);
    // The attempts that may have stored something are cleaned up once the post is live.
    expect(h.removed).toHaveLength(4);
  });

  it("a failed request while offline waits for a connection, then carries on", async () => {
    const h = harness();
    h.setOnline(false);
    h.putScript.push("net");
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "waiting_network");
    expect(h.waiting("network")).toBe(1);
    h.setOnline(true);
    h.release("network");
    await until(() => h.manager.getJob(id)?.status === "live");
  });

  it("Wi-Fi only on mobile data waits before any byte; Use data posts now", async () => {
    const h = harness();
    h.setType("cellular");
    const id = h.manager.enqueue({
      draft: reelDraft({ waitForWifi: true }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(id)?.status === "waiting_wifi");
    expect(h.puts).toEqual([]);
    h.manager.allowMobileData(id);
    await until(() => h.manager.getJob(id)?.status === "live");
  });

  it("Wi-Fi only resumes by itself when the phone joins Wi-Fi", async () => {
    const h = harness();
    h.setType("cellular");
    const id = h.manager.enqueue({
      draft: reelDraft({ waitForWifi: true }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.waiting("wifi") === 1);
    h.setType("wifi");
    h.release("wifi");
    await until(() => h.manager.getJob(id)?.status === "live");
  });

  it("fatal answers fail at once with their code", async () => {
    for (const [status, code] of [
      [413, "too_large"],
      [403, "suspended"],
      [400, "unknown"],
    ] as const) {
      const h = harness();
      h.putScript.push(status);
      const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
      await until(() => h.manager.getJob(id)?.status === "failed");
      expect(h.manager.getJob(id)?.error?.code).toBe(code);
      expect(h.sleeps).toEqual([]);
    }
  });

  it("an unfunded booking fails before any byte, and nothing is created", async () => {
    const h = harness();
    h.setCheck({ ok: false, reason: "unfunded", message: "Brands must fund this campaign" });
    const c = collab({ contentType: "reel", allowedTypes: ["Reel"] });
    const id = h.manager.enqueue({
      draft: reelDraft({ collab: c, contentType: "reel" }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(id)?.status === "failed");
    expect(h.manager.getJob(id)?.error).toEqual({ code: "unfunded", retryable: false });
    expect(h.checks).toEqual([c.bookingId]);
    expect(h.puts).toEqual([]);
    expect(h.created).toEqual([]);
    expect(h.published).toEqual([]);
  });

  it("a delivery checks the booking again and sends the post's content_type and public URLs", async () => {
    const h = harness();
    const c = collab({ contentType: "reel", allowedTypes: ["Reel", "Video"] });
    const id = h.manager.enqueue({
      draft: reelDraft({ collab: c, kind: "Video", contentType: "video", caption: "For you" }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(h.checks).toEqual([c.bookingId, c.bookingId]);
    expect(h.published).toEqual([
      {
        booking_id: c.bookingId,
        // The post, so the relay keeps one deliverable per post (v2 dedupes on it).
        post_id: h.created[0].id,
        content_type: "video",
        media_url: `https://cdn.test/${h.puts[1].path}`,
        thumbnail_url: `https://cdn.test/${h.puts[0].path}`,
        caption: "For you",
        title: "For you",
      },
    ]);
  });

  it("a failed publish is never sent again by itself: live but not sent; Send again sends it", async () => {
    const h = harness();
    // The relay may have saved it before its answer was lost: one post, one deliverable.
    h.publishScript.push("fail");
    const c = collab();
    const id = h.manager.enqueue({
      draft: reelDraft({ collab: c, contentType: "reel" }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(id)?.status === "live_unsent");
    expect(h.published).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
    expect(h.created).toHaveLength(1);
    expect(h.events.map((e) => e.type)).toEqual(["unsent"]);
    h.manager.sendAgain(id);
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(h.published).toHaveLength(2);
    expect(h.published[1].post_id).toBe(h.published[0].post_id);
    expect(h.created).toHaveLength(1);
  });

  it("a booking check that fails while delivering is tried twice more by itself", async () => {
    const h = harness();
    const c = collab();
    let calls = 0;
    h.deps.checkDeliverable = async () => {
      calls++;
      // The first check (before any upload) passes; the next two, while delivering, get no answer.
      if (calls === 2 || calls === 3) throw new TypeError("Failed to fetch");
      return { ok: true };
    };
    const id = h.manager.enqueue({
      draft: reelDraft({ collab: c, contentType: "reel" }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(calls).toBe(4);
    expect(h.sleeps).toEqual([RETRY_DELAYS_MS[0], RETRY_DELAYS_MS[1]]);
    expect(h.published).toHaveLength(1);
  });

  it("one job runs at a time; the next waits as queued", async () => {
    const h = harness();
    let release: () => void = () => {};
    h.putScript.push(
      (req) =>
        new Promise<void>((resolve) => {
          release = () => {
            req.onProgress(req.blob.size);
            resolve();
          };
        }),
    );
    const a = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    const b = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 1);
    expect(h.manager.getJob(a)?.status).toBe("uploading");
    expect(h.manager.getJob(b)?.status).toBe("queued");
    release();
    await until(() => h.manager.getJob(b)?.status === "live");
    expect(h.manager.getJob(a)?.status).toBe("live");
  });

  it("Stop posting aborts the file, drops the job, then deletes what was sent and the file it was sending", async () => {
    const h = harness();
    let signal: AbortSignal | null = null;
    h.putScript.push("ok", (req) => {
      signal = req.signal;
      return new Promise<void>((_, reject) =>
        req.signal.addEventListener("abort", () =>
          reject(Object.assign(new Error("Aborted"), { name: "AbortError" })),
        ),
      );
    });
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 2);
    h.manager.cancel(id);
    expect(signal!.aborted).toBe(true);
    expect(h.manager.getJob(id)).toBeUndefined();
    // The video may have been stored as the abort landed: it goes too, once its request ended.
    await until(() => h.removed.length === 2, "removed");
    expect(h.removed).toEqual([h.puts[0].path, h.puts[1].path]);
    await h.manager.idle();
    expect(h.created).toEqual([]);
  });

  it("a session that ended fails with auth, and Retry after sign-in finishes", async () => {
    const h = harness();
    let signedIn = false;
    h.deps.userId = async () => (signedIn ? "user-1" : null);
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed");
    expect(h.manager.getJob(id)?.error).toEqual({ code: "auth", retryable: true });
    signedIn = true;
    h.manager.retry(id);
    await until(() => h.manager.getJob(id)?.status === "live");
  });

  it("progress reaches the UI at most 4 times a second", async () => {
    const h = harness();
    let notified = 0;
    h.manager.subscribe(() => notified++);
    h.putScript.push("ok", async (req) => {
      const before = notified;
      for (let i = 1; i <= 20; i++) req.onProgress(Math.floor((req.blob.size * i) / 20));
      // Twenty progress events at the same instant: none of them reached the UI yet.
      expect(notified).toBe(before);
      h.advance(250);
      expect(notified).toBe(before + 1);
    });
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "live");
  });

  it("writes a summary to sessionStorage on each change and brings it back after a kill", async () => {
    const h = harness();
    // The media never finishes: Android closes the app mid-upload.
    h.putScript.push("ok", () => new Promise<void>(() => {}));
    h.manager.enqueue({ draft: reelDraft(), wasFirstPost: true, creatorName: "A" });
    await until(() => h.puts.length === 2);
    const saved = JSON.parse(h.storage.getItem(JOBS_KEY) ?? "[]") as Job[];
    expect(saved).toHaveLength(1);
    expect(saved[0]).not.toHaveProperty("draft");
    expect(saved[0]).toMatchObject({ kind: "Reel", wasFirstPost: true });
    // A new page life (the renderer was killed): the job comes back as killed.
    const next = createUploadManager({ ...h.deps, storage: h.storage });
    next.restore("user-1");
    expect(next.getJobs()).toEqual([
      expect.objectContaining({ status: "failed", error: { code: "killed", retryable: false } }),
    ]);
    expect(next.hasActiveJob()).toBe(false);
  });

  it("takeDraft gives a failed post's draft back for editing and forgets the job", async () => {
    const h = harness();
    h.createScript.push(new Error("Links aren't allowed in captions."));
    const d = reelDraft();
    const id = h.manager.enqueue({ draft: d, wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed");
    expect(h.manager.getJob(id)?.error?.code).toBe("moderation");
    expect(h.manager.takeDraft(id)).toBe(d);
    expect(h.manager.getJob(id)).toBeUndefined();
    // createPost was sent, so the server is asked before the files go: it has no such post.
    await until(() => h.removed.length > 0, "removed");
    expect(h.lookedUp).toEqual([d.id]);
    expect(h.removed).toEqual(h.puts.map((p) => p.path));
  });

  it("createPost's answer lost every time: paused with no Stop, and Retry finishes it as one post", async () => {
    const h = harness();
    h.createScript.push("lost", "lost", "lost", "lost", "dup");
    const d = reelDraft();
    const id = h.manager.enqueue({ draft: d, wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "paused", "paused");
    const paused = h.manager.getJob(id)!;
    expect(paused).toMatchObject({ resume: "creating", createSent: true });
    expect(canCancel(paused)).toBe(false);
    expect(
      failureCopy("network", {
        kind: "Reel",
        photos: 0,
        collab: null,
        pct: 96,
        cellular: false,
        sent: true,
      }).actions,
    ).toEqual(["retry"]);
    // Stop does nothing: the post may already be live with these files.
    h.manager.cancel(id);
    expect(h.manager.getJob(id)?.status).toBe("paused");
    expect(h.removed).toEqual([]);
    h.manager.retry(id);
    await until(() => h.manager.getJob(id)?.status === "live", "live");
    expect(new Set(h.created.map((c) => c.id))).toEqual(new Set([d.id]));
    expect(h.removed).toEqual([]);
  });

  it("failed after createPost was sent: Discard asks the server, and a live post comes back with its files", async () => {
    const h = harness();
    h.createScript.push(new Error("Internal error"));
    const d = reelDraft();
    const id = h.manager.enqueue({ draft: d, wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed", "failed");
    expect(h.manager.getJob(id)).toMatchObject({ error: { code: "unknown" }, createSent: true });
    expect(
      failureCopy("unknown", {
        kind: "Reel",
        photos: 0,
        collab: null,
        pct: 96,
        cellular: false,
        sent: true,
      }).actions,
    ).toEqual(["retry", "discard"]);
    h.setFound({ title: "Reel by A", caption: "Sunday market" });
    h.manager.cancel(id);
    await until(() => h.manager.getJob(id)?.status === "live", "live again");
    expect(h.lookedUp).toEqual([d.id]);
    expect(h.removed).toEqual([]);
    expect(h.events.map((e) => e.type)).toEqual(["failed", "live"]);
  });

  it("…and a post the server doesn't have goes; with no answer it waits, checking, and finishes once the server says", async () => {
    const gone = harness();
    gone.createScript.push(new Error("Internal error"));
    const a = gone.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => gone.manager.getJob(a)?.status === "failed", "failed");
    gone.manager.cancel(a);
    await until(() => gone.removed.length > 0, "removed");
    expect(gone.removed).toEqual(gone.puts.map((p) => p.path));
    expect(gone.manager.getJob(a)).toBeUndefined();

    const silent = harness();
    silent.createScript.push(new Error("Internal error"));
    silent.setFound("error");
    const b = silent.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => silent.manager.getJob(b)?.status === "failed", "failed");
    silent.manager.cancel(b);
    await until(() => silent.lookedUp.length > 0, "looked up");
    await new Promise((r) => setTimeout(r, 0));
    expect(silent.removed).toEqual([]);
    // Not dropped: it says it is checking (only Discard), and is asked again once back online.
    expect(silent.manager.getJob(b)).toMatchObject({
      status: "failed",
      createSent: true,
      error: { code: "killed", retryable: false },
    });
    expect(silent.manager.getJob(b)?.draft).toBeNull();
    expect(silent.waiting("wake")).toBe(1);
    silent.setFound(null);
    silent.release("wake");
    await until(() => silent.manager.getJob(b) === undefined, "discarded");
    expect(silent.lookedUp).toHaveLength(2);
    expect(silent.removed).toEqual(silent.puts.map((p) => p.path));

    // The server had it after all: it comes back live, files kept.
    const late = harness();
    late.createScript.push(new Error("Internal error"));
    late.setFound("error");
    const c = late.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => late.manager.getJob(c)?.status === "failed", "failed");
    late.manager.cancel(c);
    await until(() => late.waiting("wake") === 1, "asking again on wake");
    late.setFound({ title: "Reel by A", caption: "Sunday market" });
    late.release("wake");
    await until(() => late.manager.getJob(c)?.status === "live", "live");
    expect(late.removed).toEqual([]);
  });

  it("closed while creating: on restore the server is asked, and a live post shows as live", async () => {
    const h = harness();
    h.putScript.push("ok", "ok");
    h.deps.createPost = () => new Promise(() => {});
    const d = reelDraft();
    h.manager.enqueue({ draft: d, wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJobs()[0]?.status === "creating", "creating");
    // A new page life: the job comes back killed but unsure, and the server has the post.
    h.setFound({ title: "Reel by A", caption: "Sunday market" });
    const next = createUploadManager({ ...h.deps, storage: h.storage });
    const events: string[] = [];
    next.onEvent((e) => events.push(e.type));
    next.restore("user-1");
    await until(() => next.getJobs()[0]?.status === "live", "live");
    expect(h.lookedUp).toEqual([d.id]);
    expect(events).toEqual(["live"]);

    // A booking's post comes back live but not sent, with Send again.
    const booked = restoreJob(
      summarize({ ...job({ status: "creating" }, draft({ collab: collab() })), createSent: true }),
    )!;
    expect(booked).toMatchObject({ status: "failed", error: { code: "killed" }, createSent: true });
    expect(reduceJob(booked, { type: "FOUND", at: 5, title: "t", caption: "c" })).toMatchObject({
      status: "live_unsent",
      post: { title: "t", caption: "c" },
    });
    // No post: its files can go.
    expect(reduceJob(booked, { type: "NOT_FOUND" })).toMatchObject({ createSent: false });
  });

  it("an UploadError from a dependency keeps its code", async () => {
    const h = harness();
    h.deps.validate = async () => {
      throw new UploadError("bad_file");
    };
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed");
    expect(h.manager.getJob(id)?.error?.code).toBe("bad_file");
  });

  it("a live post refreshes the feeds, the creator's posts and profile, and a delivery's bookings", () => {
    const plain = job({ status: "live" });
    expect(liveQueryKeys(plain, "u1")).toEqual([
      ["posts"],
      ["my-posts", "u1"],
      ["my-profile", "u1"],
      ["my-profile-mini"],
    ]);
    const booked = job({ status: "live" }, draft({ collab: collab() }));
    expect(liveQueryKeys(booked, "u1")).toContainEqual(["collab", "bookings"]);
  });
});

// ---------- a post belongs to the creator who made it ----------

const abortError = () => Object.assign(new Error("Aborted"), { name: "AbortError" });

/** A put that hangs until its signal aborts. */
const hanging = (req: PutRequest) =>
  new Promise<void>((_, reject) =>
    req.signal.addEventListener("abort", () => reject(abortError())),
  );

describe("posts and the signed-in creator", () => {
  it("a post waiting for Wi-Fi never goes up under the next creator to sign in", async () => {
    const h = harness();
    h.setType("cellular");
    const id = h.manager.enqueue({
      draft: reelDraft({ waitForWifi: true }),
      wasFirstPost: false,
      creatorName: "Amina",
    });
    await until(() => h.waiting("wifi") === 1, "waiting for Wi-Fi");
    expect(JSON.parse(h.storage.getItem(JOBS_KEY) ?? "[]")).toEqual([
      expect.objectContaining({ ownerId: "user-1" }),
    ]);
    // Amina signed out and Baraka signed in, before any event reached this manager.
    h.setUser("user-2");
    h.setType("wifi");
    h.release("wifi");
    await until(() => h.manager.getJob(id)?.status === "failed", "failed");
    expect(h.manager.getJob(id)?.error).toEqual({ code: "other_account", retryable: false });
    expect(h.puts).toEqual([]);
    expect(h.created).toEqual([]);
    // It never comes back by itself: not on a connection, a wake or a Retry.
    h.release("network");
    h.release("wake");
    h.manager.retry(id);
    await h.manager.idle();
    expect(h.manager.getJob(id)?.status).toBe("failed");
    expect(h.puts).toEqual([]);
    expect(
      failureCopy("other_account", {
        kind: "Reel",
        photos: 0,
        collab: null,
        pct: 5,
        cellular: false,
      }).actions,
    ).toEqual(["discard"]);
    // Discard only lets it go: nothing of Amina's is looked up or deleted as Baraka.
    expect(h.manager.cancel(id)).toBe(true);
    expect(h.manager.getJob(id)).toBeUndefined();
    expect(h.lookedUp).toEqual([]);
    expect(h.removed).toEqual([]);
  });

  it("the post isn't created under another account either", async () => {
    const h = harness();
    // The first file's check is slow; the session changes while it runs.
    const validation = { release: () => {} };
    h.deps.validate = (path) => {
      h.validated.push(path);
      if (h.validated.length > 1) return Promise.resolve({ contentType: "x" });
      return new Promise((resolve) => (validation.release = () => resolve({ contentType: "x" })));
    };
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.validated.length === 1, "validating");
    h.setUser("user-2");
    validation.release();
    await until(() => h.manager.getJob(id)?.status === "failed", "failed");
    expect(h.manager.getJob(id)?.error?.code).toBe("other_account");
    expect(h.created).toEqual([]);
  });

  it("a sign-in finishes only that creator's posts; another account's sign-in lets them go", async () => {
    const other = harness();
    other.setUser(null);
    const a = other.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => other.manager.getJob(a)?.status === "failed", "failed");
    expect(other.manager.getJob(a)?.error?.code).toBe("auth");
    other.signIn("user-2");
    expect(other.manager.getJob(a)).toBeUndefined();
    await other.manager.idle();
    expect(other.puts).toEqual([]);
    expect(other.created).toEqual([]);

    const same = harness();
    same.setUser(null);
    const b = same.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => same.manager.getJob(b)?.status === "failed", "failed");
    same.signIn("user-1");
    await until(() => same.manager.getJob(b)?.status === "live", "live");
    expect(same.puts.every((p) => p.path.startsWith("user-1/"))).toBe(true);
  });

  it("a sign-out stops a running post where it is; the creator's next sign-in finishes it", async () => {
    const h = harness();
    h.putScript.push("ok", hanging);
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 2, "sending the video");
    h.signOut();
    expect(h.manager.getJob(id)).toMatchObject({ status: "failed", error: { code: "auth" } });
    expect(h.puts[1].signal.aborted).toBe(true);
    await h.manager.idle();
    h.signIn("user-1");
    await until(() => h.manager.getJob(id)?.status === "live", "live");
    expect(h.puts.filter((p) => p.path.endsWith("cover.jpg"))).toHaveLength(1);
    expect(h.created).toHaveLength(1);
  });

  it("signing out ends the creator's posts first, while the session can still delete their files", async () => {
    const session = new Map<string, string>([
      ["sokosauti.create.draft.v1", "{}"],
      ["sokosauti.create.pending", "{}"],
      ["sokosauti.create.justPosted", "{}"],
    ]);
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => session.get(k) ?? null,
      setItem: (k: string, v: string) => void session.set(k, v),
      removeItem: (k: string) => void session.delete(k),
    });
    try {
      const h = harness();
      h.putScript.push("ok", hanging);
      const removal = { done: () => {} };
      h.deps.remove = async (paths) => {
        h.removed.push(...paths);
        await new Promise<void>((resolve) => (removal.done = resolve));
      };
      const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
      await until(() => h.puts.length === 2, "sending the video");
      let ended = false;
      const ending = h.manager.endSession().then(() => (ended = true));
      expect(h.manager.getJob(id)).toBeUndefined();
      expect(h.puts[1].signal.aborted).toBe(true);
      // Once the video's request has ended: the cover, and the video in case it was stored.
      await until(() => h.removed.length === 2, "deleting");
      expect(h.removed).toEqual([h.puts[0].path, h.puts[1].path]);
      // Sign-out waits for the delete (the session must still be there for it).
      await new Promise((r) => setTimeout(r, 0));
      expect(ended).toBe(false);
      removal.done();
      await ending;
      expect(JSON.parse(h.storage.getItem(JOBS_KEY) ?? "null")).toEqual([]);
      expect([...session.keys()]).toEqual([]);
      await h.manager.idle();
      expect(h.created).toEqual([]);

      // A delete that never answers holds sign-out for a few seconds at most.
      const slow = harness();
      slow.deps.remove = () => new Promise(() => {});
      const failed = slow.manager.enqueue({
        draft: reelDraft(),
        wasFirstPost: false,
        creatorName: "A",
      });
      slow.putScript.push("ok", 400);
      await until(() => slow.manager.getJob(failed)?.status === "failed", "failed");
      let done = false;
      const slowEnding = slow.manager.endSession().then(() => (done = true));
      await new Promise((r) => setTimeout(r, 0));
      expect(done).toBe(false);
      slow.advance(5000);
      await slowEnding;
      expect(slow.manager.getJobs()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a post being created gets a few seconds to finish at sign-out, then is let go with its files", async () => {
    const h = harness();
    h.deps.createPost = () => new Promise(() => {});
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "creating", "creating");
    let ended = false;
    const ending = h.manager.endSession().then(() => (ended = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(ended).toBe(false);
    h.advance(SIGN_OUT_WAIT_MS);
    await ending;
    expect(h.manager.getJobs()).toEqual([]);
    expect(h.removed).toEqual([]);
    // Not a booking: nothing is kept for the next sign-in.
    expect(JSON.parse(h.storage.getItem(JOBS_KEY) ?? "null")).toEqual([]);
  });

  it("after a reload only the signed-in creator's posts come back", async () => {
    const h = harness();
    h.putScript.push("ok", () => new Promise<void>(() => {}));
    h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 2);
    const mine = createUploadManager({ ...h.deps, storage: h.storage });
    mine.restore("user-1");
    expect(mine.getJobs()).toEqual([
      expect.objectContaining({ ownerId: "user-1", error: { code: "killed", retryable: false } }),
    ]);
    const theirs = createUploadManager({ ...h.deps, storage: h.storage });
    theirs.restore("user-2");
    expect(theirs.getJobs()).toEqual([]);
    // And the other creator's summary is gone from the phone.
    expect(JSON.parse(h.storage.getItem(JOBS_KEY) ?? "null")).toEqual([]);
  });
});

describe("stopping and feed playback", () => {
  it("Stop posting while the session is read sends no file", async () => {
    const h = harness();
    let release: (uid: string) => void = () => {};
    let id = "";
    h.deps.userId = () =>
      h.manager.getJob(id)?.status === "uploading"
        ? new Promise<string>((r) => (release = r))
        : Promise.resolve("user-1");
    id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "uploading", "uploading");
    await new Promise((r) => setTimeout(r, 0));
    expect(h.manager.cancel(id)).toBe(true);
    release("user-1");
    await h.manager.idle();
    expect(h.puts).toEqual([]);
  });

  it("Stop once the post is being created does nothing, and says so", async () => {
    const h = harness();
    h.deps.createPost = () => new Promise(() => {});
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "creating", "creating");
    expect(h.manager.cancel(id)).toBe(false);
    expect(h.manager.getJob(id)?.status).toBe("creating");
    expect(h.removed).toEqual([]);
  });

  it("a paused or waiting post isn't working: feed reels and the normaliser carry on", async () => {
    const h = harness();
    h.setType("cellular");
    const id = h.manager.enqueue({
      draft: reelDraft({ waitForWifi: true }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(id)?.status === "waiting_wifi", "waiting for Wi-Fi");
    expect(h.manager.hasActiveJob()).toBe(true);
    expect(h.manager.hasWorkingJob()).toBe(false);

    const busy = harness();
    busy.putScript.push(hanging);
    busy.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => busy.puts.length === 1, "uploading");
    expect(busy.manager.hasWorkingJob()).toBe(true);
  });
});

describe("closed while creating, and the answer never came", () => {
  it("shows that it is checking, asks again when the phone is back, and never offers Choose again meanwhile", async () => {
    const h = harness();
    h.deps.createPost = () => new Promise(() => {});
    const d = reelDraft();
    h.manager.enqueue({ draft: d, wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJobs()[0]?.status === "creating", "creating");
    h.setFound("error");
    const next = createUploadManager({ ...h.deps, storage: h.storage });
    next.restore("user-1");
    await until(() => h.lookedUp.length === 1, "asked once");
    await new Promise((r) => setTimeout(r, 0));
    const job = next.getJobs()[0];
    expect(job).toMatchObject({ status: "failed", createSent: true, error: { code: "killed" } });
    const copy = failureCopy("killed", {
      kind: "Reel",
      photos: 0,
      collab: null,
      pct: 96,
      cellular: false,
      sent: job.createSent,
    });
    expect(copy.title).toBe("Checking whether your video posted…");
    expect(copy.actions).toEqual(["discard"]);
    // The phone is back: asked again, and the post is live.
    h.setFound({ title: "Reel by A", caption: "Sunday market" });
    h.release("wake");
    await until(() => next.getJobs()[0]?.status === "live", "live");
    expect(h.lookedUp).toEqual([d.id, d.id]);
  });
});

// ---------- the session coming and going around a post ----------

/** A promise the test settles by hand. */
function held<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const bookingDraft = () => reelDraft({ collab: collab(), contentType: "reel" });

describe("a booking's post and its label", () => {
  it("keeps whether createPost wrote the booking, for JustPosted's label", async () => {
    for (const [answer, booked] of [
      ["booked", true],
      ["ok", false],
    ] as const) {
      const h = harness();
      h.createScript.push(answer);
      const id = h.manager.enqueue({
        draft: bookingDraft(),
        wasFirstPost: false,
        creatorName: "A",
      });
      await until(() => h.manager.getJob(id)?.status === "live", "live");
      expect(h.manager.getJob(id)?.post?.booked).toBe(booked);
    }
  });
});

/** A summary storage of a booking post that went live but didn't reach the brand (Send again). */
async function liveUnsentSummary(): Promise<{ saved: string; id: string }> {
  const first = harness();
  first.publishScript.push("fail");
  const id = first.manager.enqueue({
    draft: bookingDraft(),
    wasFirstPost: false,
    creatorName: "A",
  });
  await until(() => first.manager.getJob(id)?.status === "live_unsent", "live but not sent");
  return { saved: first.storage.getItem(JOBS_KEY)!, id };
}

const storedIds = (h: ReturnType<typeof harness>) =>
  (JSON.parse(h.storage.getItem(JOBS_KEY) ?? "[]") as Array<{ id: string }>).map((s) => s.id);

describe("a session that can't be read yet, or comes back later", () => {
  it("a summary the boot couldn't claim comes back at sign-in, and nothing written meanwhile overwrites it", async () => {
    const { saved, id } = await liveUnsentSummary();
    // Reopened hours later offline: the token expired and its refresh failed, so the boot saw no
    // session.
    const h = harness();
    h.storage.setItem(JOBS_KEY, saved);
    h.setUser(null);
    h.manager.restore(null);
    expect(h.manager.getJobs()).toEqual([]);
    // Anything written before the session is back keeps the summary.
    h.advance(60_000);
    const next = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(next)?.status === "failed", "failed");
    expect(storedIds(h)).toEqual([id, next]);
    // The session comes back: the post is shown again, with Send again.
    h.signIn("user-1");
    expect(h.manager.getJob(id)).toMatchObject({ status: "live_unsent", error: { code: "relay" } });
    await until(() => h.manager.getJob(next)?.status === "live", "the new post");
    expect(storedIds(h)).toEqual(expect.arrayContaining([id, next]));
    h.manager.sendAgain(id);
    await until(() => h.manager.getJob(id)?.status === "live", "sent");
    expect(h.published).toHaveLength(1);
  });

  it("another creator's sign-in drops the summary that waited, as at boot", async () => {
    const { saved } = await liveUnsentSummary();
    const h = harness();
    h.storage.setItem(JOBS_KEY, saved);
    h.setUser(null);
    h.manager.restore(null);
    h.signIn("user-2");
    expect(h.manager.getJobs()).toEqual([]);
    expect(storedIds(h)).toEqual([]);
  });

  it("offline with no readable session, a step waits for the network instead of asking to sign in", async () => {
    const h = harness();
    const v = held<unknown>();
    h.deps.validate = (path) => {
      h.validated.push(path);
      return v.promise;
    };
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.validated.length === 1, "validating");
    // Offline long enough for the token to expire: the refresh can't reach the server.
    h.setUser(null);
    h.setOnline(false);
    v.resolve({ contentType: "x" });
    await until(() => h.manager.getJob(id)?.status === "waiting_network", "waiting");
    expect(h.manager.getJob(id)?.error).toBeNull();
    expect(h.created).toEqual([]);
    // Back online, the session refreshed: it carries on as one post.
    h.setUser("user-1");
    h.setOnline(true);
    h.deps.validate = async () => ({ contentType: "x" });
    h.release("network");
    await until(() => h.manager.getJob(id)?.status === "live", "live");
    expect(h.created).toHaveLength(1);
  });

  it("online with no session, it is still a sign-out (auth)", async () => {
    const h = harness();
    h.setUser(null);
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed", "failed");
    expect(h.manager.getJob(id)?.error?.code).toBe("auth");
  });
});

describe("a booking post that is live stays live whatever happens to the session", () => {
  it("Send again with no session leaves it live but not sent, and it sends once the creator is back", async () => {
    const { saved, id } = await liveUnsentSummary();
    const h = harness();
    h.storage.setItem(JOBS_KEY, saved);
    h.manager.restore("user-1");
    h.setUser(null);
    h.manager.sendAgain(id);
    await h.manager.idle();
    expect(h.manager.getJob(id)).toMatchObject({ status: "live_unsent", error: { code: "relay" } });
    expect(h.events.map((e) => e.type)).not.toContain("failed");
    expect(h.published).toEqual([]);
    // Nothing to wait for with no session: it says so at once.
    expect(h.sleeps).toEqual([]);
    h.signIn("user-1");
    h.manager.sendAgain(id);
    await until(() => h.manager.getJob(id)?.status === "live", "sent");
    expect(h.published).toHaveLength(1);
    expect(h.lookedUp).toEqual([]);
  });

  it("a sign-out while it is delivered lets that step end: live but not sent, never auth", async () => {
    const h = harness();
    const pub = held<unknown>();
    h.deps.publishDeliverable = (payload) => {
      h.published.push(payload);
      return pub.promise;
    };
    const id = h.manager.enqueue({ draft: bookingDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.published.length === 1, "publishing");
    h.signOut();
    expect(h.manager.getJob(id)?.status).toBe("delivering");
    pub.reject(new Error("JWT expired"));
    await h.manager.idle();
    expect(h.manager.getJob(id)).toMatchObject({ status: "live_unsent", error: { code: "relay" } });
    expect(h.events.map((e) => e.type)).toEqual(["unsent"]);
  });

  it("a session that ends just after the post was created: live but not sent", async () => {
    const h = harness();
    const made = held<void>();
    h.deps.createPost = async (input) => {
      h.created.push(input);
      await made.promise;
      return { id: input.id };
    };
    const id = h.manager.enqueue({ draft: bookingDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.created.length === 1, "creating");
    h.setUser(null);
    made.resolve();
    await h.manager.idle();
    expect(h.manager.getJob(id)).toMatchObject({ status: "live_unsent", error: { code: "relay" } });
    expect(h.published).toEqual([]);
  });

  it("another account's session never sends it or shows it as live here", async () => {
    const h = harness();
    const made = held<void>();
    h.deps.createPost = async (input) => {
      h.created.push(input);
      await made.promise;
      return { id: input.id };
    };
    const id = h.manager.enqueue({ draft: bookingDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.created.length === 1, "creating");
    h.setUser("user-2");
    made.resolve();
    await h.manager.idle();
    expect(h.manager.getJob(id)?.error?.code).toBe("other_account");
    expect(h.events.map((e) => e.type)).not.toContain("unsent");
    expect(h.published).toEqual([]);
  });

  it("Retry on a booking post that was created goes back to its brand step only", () => {
    const created = job(
      {
        status: "failed",
        error: { code: "auth", retryable: true },
        post: { title: "Reel by A", caption: "Sunday market" },
        createSent: true,
      },
      draft({ collab: collab() }),
    );
    expect(reduceJob(created, { type: "RETRY" }).status).toBe("delivering");
    const notYet = { ...created, post: null };
    expect(reduceJob(notYet, { type: "RETRY" }).status).toBe("queued");
  });
});

describe("signing out while a booking post is created or delivered", () => {
  it("the step finishes first, so the brand gets the post", async () => {
    const h = harness();
    const made = held<void>();
    h.deps.createPost = async (input) => {
      h.created.push(input);
      await made.promise;
      return { id: input.id };
    };
    h.manager.enqueue({ draft: bookingDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.created.length === 1, "creating");
    let ended = false;
    const ending = h.manager.endSession().then(() => (ended = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(ended).toBe(false);
    made.resolve();
    await ending;
    expect(h.published).toHaveLength(1);
    expect(h.manager.getJobs()).toEqual([]);
    expect(storedIds(h)).toEqual([]);
  });

  it("not delivered in time: its summary stays for the creator's next sign-in, with Send again", async () => {
    const h = harness();
    h.deps.publishDeliverable = (payload) => {
      h.published.push(payload);
      return new Promise(() => {});
    };
    const id = h.manager.enqueue({ draft: bookingDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.published.length === 1, "publishing");
    const ending = h.manager.endSession();
    h.advance(SIGN_OUT_WAIT_MS);
    await ending;
    expect(h.manager.getJobs()).toEqual([]);
    expect(storedIds(h)).toEqual([id]);
    h.signOut();
    h.signIn("user-1");
    expect(h.manager.getJob(id)).toMatchObject({ status: "live_unsent", error: { code: "relay" } });
  });

  it("…but another creator's sign-in drops it, and so does deleting the account", async () => {
    const h = harness();
    h.publishScript.push("fail");
    const id = h.manager.enqueue({ draft: bookingDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "live_unsent", "live but not sent");
    await h.manager.endSession();
    expect(storedIds(h)).toEqual([id]);
    h.signIn("user-2");
    expect(h.manager.getJobs()).toEqual([]);
    expect(storedIds(h)).toEqual([]);

    const gone = harness();
    gone.publishScript.push("fail");
    const g = gone.manager.enqueue({
      draft: bookingDraft(),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => gone.manager.getJob(g)?.status === "live_unsent", "live but not sent");
    await gone.manager.endSession({ forget: true });
    expect(storedIds(gone)).toEqual([]);
  });
});

describe("a file stored just as its post is stopped", () => {
  it("is deleted with the job, after its request ended", async () => {
    const h = harness();
    const sent = held<void>();
    // The video's bytes are all sent and storage keeps it: the abort lands too late to stop it.
    h.putScript.push("ok", () => sent.promise);
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 2, "sending the video");
    expect(h.manager.cancel(id)).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    // Nothing is deleted while that request is still out.
    expect(h.removed).toEqual([]);
    sent.resolve();
    await until(() => h.removed.length === 2, "deleted");
    expect(h.removed).toEqual([h.puts[0].path, h.puts[1].path]);
  });

  it("a request that doesn't end holds the delete for a second at most", async () => {
    const h = harness();
    h.putScript.push("ok", () => new Promise<void>(() => {}));
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 2, "sending the video");
    h.manager.cancel(id);
    await new Promise((r) => setTimeout(r, 0));
    expect(h.removed).toEqual([]);
    h.advance(STEP_END_WAIT_MS);
    await until(() => h.removed.length === 2, "deleted");
  });

  it("…and at sign-out", async () => {
    const h = harness();
    const sent = held<void>();
    h.putScript.push("ok", () => sent.promise);
    h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 2, "sending the video");
    const ending = h.manager.endSession();
    sent.resolve();
    await ending;
    expect(h.removed).toEqual([h.puts[0].path, h.puts[1].path]);
  });
});

describe("feed playback with two posts", () => {
  it("a post queued behind one that is paused or waiting for Wi-Fi doesn't stop the feed", async () => {
    const h = harness();
    h.setType("cellular");
    const a = h.manager.enqueue({
      draft: reelDraft({ waitForWifi: true }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(a)?.status === "waiting_wifi", "waiting for Wi-Fi");
    const b = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    expect(h.manager.getJob(b)?.status).toBe("queued");
    expect(h.manager.hasActiveJob()).toBe(true);
    expect(h.manager.hasWorkingJob()).toBe(false);

    const p = harness();
    p.putScript.push("ok", "net", "net", "net", "net");
    const c = p.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => p.manager.getJob(c)?.status === "paused", "paused");
    const d = p.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    expect(p.manager.getJob(d)?.status).toBe("queued");
    expect(p.manager.hasWorkingJob()).toBe(false);
    // Retry: the first post works again, and so the feed waits.
    p.manager.retry(c);
    expect(p.manager.hasWorkingJob()).toBe(true);
  });

  it("a queued post with nothing waiting ahead of it counts: it starts next", async () => {
    const h = harness();
    h.putScript.push("ok", hanging);
    const a = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.puts.length === 2, "uploading");
    h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    expect(h.manager.hasWorkingJob()).toBe(true);
    // The first is stopped: the queued one is about to run.
    h.manager.cancel(a);
    expect(h.manager.hasWorkingJob()).toBe(true);
  });
});

describe("the bake keeps every photo whole unless the creator crops (owner, 30 Oct 2026)", () => {
  it("asks for a whole photo inside R where the composer showed one, and fills R elsewhere", async () => {
    const h = harness();
    const asked: Array<{ key: string; crop: unknown; ratio: number; opts: unknown }> = [];
    h.deps.compressPhoto = async (file, crop, ratio, opts) => {
      asked.push({ key: (file as File).name, crop, ratio, opts });
      return { blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }) };
    };
    const jpeg = (name: string) => new File([new Uint8Array(9000)], name);
    const crop = { x: 0, y: 660, w: 1080, h: 720 };
    const id = h.manager.enqueue({
      draft: draft({
        aspect: "original",
        media: [
          // Photo 1 is 3:2 (R 1.5); a 16:9 and a 9:16 sit inside it; the last was cropped.
          photo({ key: "a", file: jpeg("a.jpg"), width: 3000, height: 2000 }),
          photo({ key: "b", file: jpeg("b.jpg"), width: 1920, height: 1080 }),
          photo({ key: "c", file: jpeg("c.jpg"), width: 1080, height: 1920 }),
          photo({ key: "d", file: jpeg("d.jpg"), width: 1080, height: 1920 }),
        ],
        crops: { d: crop },
        caption: "",
      }),
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    const base = { black: false, rotation: 0, look: null };
    expect(asked).toEqual([
      { key: "a.jpg", crop: null, ratio: 1.5, opts: base },
      { key: "b.jpg", crop: null, ratio: 1.5, opts: { ...base, fit: "contain" } },
      { key: "c.jpg", crop: null, ratio: 1.5, opts: { ...base, fit: "contain" } },
      { key: "d.jpg", crop, ratio: 1.5, opts: base },
    ]);
  });

  it("4:5 is the creator's choice: every photo is cut to it, as before", async () => {
    const h = harness();
    const fits: unknown[] = [];
    h.deps.compressPhoto = async (_file, _crop, _ratio, opts) => {
      fits.push(opts?.fit);
      return { blob: new Blob([new Uint8Array(500)], { type: "image/jpeg" }) };
    };
    const id = h.manager.enqueue({
      draft: draft({
        aspect: "4:5",
        media: [
          photo({ key: "a", width: 3000, height: 2000 }),
          photo({ key: "b", width: 1080, height: 1920 }),
        ],
        caption: "",
      }),
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(fits).toEqual([undefined, undefined]);
  });
});

// ---------- the copy path (create-v3 5.11): Trim and Sound off ----------

describe("the copy path", () => {
  /** A fake editVideo: answers a copy of `bytes`, or what `script` says. */
  function withEditor(
    h: ReturnType<typeof harness>,
    script: Array<"ok" | "space" | "fail" | "hang"> = [],
  ) {
    const calls: Array<{ jobId: string; trim: unknown; mute: boolean; file: File }> = [];
    const dropped: string[] = [];
    let release: (() => void) | null = null;
    h.deps.editVideo = (input) => {
      calls.push({ jobId: input.jobId, trim: input.trim, mute: input.mute, file: input.file });
      input.onProgress(0.5);
      const b = script.shift() ?? "ok";
      if (b === "space") {
        return Promise.reject(new VideoEditError("edit_space", "quota", 74_000_000));
      }
      if (b === "fail") return Promise.reject(new VideoEditError("edit_failed", "codec"));
      if (b === "hang") {
        return new Promise((resolve, reject) => {
          release = () => resolve(new Blob([new Uint8Array(1000)], { type: "video/mp4" }));
          input.signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("Aborted"), { name: "AbortError" })),
          );
        });
      }
      input.onProgress(1);
      return Promise.resolve(new Blob([new Uint8Array(1500)], { type: "video/mp4" }));
    };
    h.deps.dropEdit = async (jobId) => {
      dropped.push(jobId);
    };
    return { calls, dropped, release: () => release?.() };
  }

  // The manager reads its deps when it runs a step, so the editor is set before enqueueing.
  const trimmedReel = (over: Partial<Draft> = {}) =>
    reelDraft({
      media: [
        video({
          key: "v",
          bytes: 4096,
          mime: "video/quicktime",
          file: new File([new Uint8Array(4096)], "v.mov", { type: "video/quicktime" }),
          duration: 134,
        }),
      ],
      trim: { start: 10.5, end: 52 },
      ...over,
    });

  it("uploads the trimmed copy as an MP4, never the original, then drops it once live", async () => {
    const h = harness();
    const ed = withEditor(h);
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "live", "live");
    expect(ed.calls).toEqual([
      { jobId: id, trim: { start: 10.5, end: 52 }, mute: false, file: expect.any(File) },
    ]);
    expect(h.puts.map((p) => [p.path.split("-").pop(), p.contentType, p.blob.size])).toEqual([
      ["cover.jpg", "image/jpeg", 200],
      ["media.mp4", "video/mp4", 1500],
    ]);
    // The copy is not normalised on the phone: the background normaliser may still smooth it.
    expect(h.created[0].video_normalized).toBe(false);
    expect(ed.dropped).toEqual([id]);
  });

  it("Sound off alone goes through the copy path too", async () => {
    const h = harness();
    const ed = withEditor(h);
    const id = h.manager.enqueue({
      draft: reelDraft({ mute: true }),
      wasFirstPost: false,
      creatorName: "A",
    });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(ed.calls[0]).toMatchObject({ trim: null, mute: true });
    expect(h.puts[1].blob.size).toBe(1500);
  });

  it("an untouched video skips it and posts the picked file as it is", async () => {
    const h = harness();
    const ed = withEditor(h);
    const id = h.manager.enqueue({ draft: reelDraft(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "live");
    expect(ed.calls).toEqual([]);
    expect(h.puts[1].blob.size).toBe(4096);
    expect(ed.dropped).toEqual([]);
  });

  it("weighs 2 to 15 % while preparing and says so on the row", () => {
    const j = newJob({
      id: "j",
      ownerId: "u",
      draft: trimmedReel(),
      thumbUrl: null,
      wasFirstPost: false,
      creatorName: "A",
      now: 0,
    });
    expect(j.videoEdit).toBe(true);
    const preparing = reduceJob(reduceJob(reduceJob(j, { type: "START" }), { type: "CHECKED" }), {
      type: "EDIT_PROGRESS",
      fraction: 0.5,
    });
    expect(computePct(preparing)).toBeCloseTo(8.5);
    expect(rowSubtitle(preparing)).toBe("Preparing video · 9%");
    const uploading = reduceJob(preparing, { type: "PREPARED", totalBytes: 100, count: 2 });
    expect(computePct({ ...uploading, sentBytes: 50 })).toBeCloseTo(53.5);
    // A plain video keeps today's weights.
    const plain = newJob({
      id: "k",
      ownerId: "u",
      draft: reelDraft(),
      thumbUrl: null,
      wasFirstPost: false,
      creatorName: "A",
      now: 0,
    });
    expect(plain.videoEdit).toBe(false);
  });

  it("a failed copy fails the post closed: nothing uploaded, Try again makes it again", async () => {
    const h = harness();
    const ed = withEditor(h, ["fail"]);
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed", "failed");
    expect(h.puts).toEqual([]);
    expect(h.manager.getJob(id)?.error).toMatchObject({ code: "edit_failed", retryable: true });
    h.manager.retry(id);
    await until(() => h.manager.getJob(id)?.status === "live", "live after retry");
    expect(ed.calls).toHaveLength(2);
    expect(h.puts.map((p) => p.blob.size)).toEqual([200, 1500]);
  });

  it("a full phone fails with edit_space and how much to free", async () => {
    const h = harness();
    withEditor(h, ["space"]);
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed");
    const job = h.manager.getJob(id)!;
    expect(job.error).toMatchObject({ code: "edit_space", need: 74_000_000 });
    expect(
      failureCopy("edit_space", {
        kind: job.kind,
        photos: 0,
        collab: null,
        pct: job.displayPct,
        cellular: false,
        edit: { muteOnly: false, need: job.error?.need },
      }).body,
    ).toBe("Not enough space on your phone to prepare this video. Free up 74 MB and try again.");
    expect(h.puts).toEqual([]);
  });

  it("a phone with no copy path fails edit_failed rather than post the original", async () => {
    const h = harness();
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed");
    expect(h.manager.getJob(id)?.error?.code).toBe("edit_failed");
    expect(h.puts).toEqual([]);
  });

  it("Stop posting mid-copy stops it, and the copy is dropped", async () => {
    const h = harness();
    const ed = withEditor(h, ["hang"]);
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => ed.calls.length === 1, "copy started");
    expect(h.manager.cancel(id)).toBe(true);
    await h.manager.idle();
    expect(h.manager.getJob(id)).toBeUndefined();
    expect(h.puts).toEqual([]);
    // Dropped when stopped (the copy may still be open then), and again once the step has ended.
    expect(ed.dropped).toEqual([id, id]);
  });

  it("a copy the worker finished after Stop posting is dropped then, not left for the 24 h sweep", async () => {
    const h = harness();
    const drops: Array<{ id: string; when: string }> = [];
    let finish: (() => void) | null = null;
    let phase = "copying";
    h.deps.editVideo = (input) => {
      input.onProgress(0.99);
      // The cancel reached the worker while it was finishing the file: it still answers with it.
      return new Promise((resolve) => {
        finish = () => {
          phase = "committed";
          resolve(new File([new Uint8Array(1500)], "x.mp4", { type: "video/mp4" }));
        };
      });
    };
    h.deps.dropEdit = async (jobId) => {
      drops.push({ id: jobId, when: phase });
    };
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => finish !== null, "copy started");
    expect(h.manager.cancel(id)).toBe(true);
    expect(drops).toEqual([{ id, when: "copying" }]);
    finish!();
    await until(() => drops.length === 2, "dropped again");
    expect(drops[1]).toEqual({ id, when: "committed" });
    await h.manager.idle();
    expect(h.puts).toEqual([]);
  });

  it("a stop that keeps the job (signed out mid-copy) keeps its copy for the job's own exit", async () => {
    const h = harness();
    const drops: string[] = [];
    let finish: (() => void) | null = null;
    h.deps.editVideo = () =>
      new Promise((resolve) => {
        finish = () => resolve(new File([new Uint8Array(1500)], "x.mp4", { type: "video/mp4" }));
      });
    h.deps.dropEdit = async (jobId) => {
      drops.push(jobId);
    };
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => finish !== null, "copy started");
    h.signOut();
    finish!();
    await h.manager.idle();
    expect(h.manager.getJob(id)?.error?.code).toBe("auth");
    expect(drops).toEqual([]);
    h.manager.dismiss(id);
    expect(drops).toEqual([id]);
  });

  it("a failed post's copy is dropped when it is discarded or dismissed", async () => {
    const h = harness();
    const ed = withEditor(h);
    h.putScript.push(413);
    const id = h.manager.enqueue({ draft: trimmedReel(), wasFirstPost: false, creatorName: "A" });
    await until(() => h.manager.getJob(id)?.status === "failed");
    expect(ed.dropped).toEqual([]);
    h.manager.dismiss(id);
    expect(ed.dropped).toEqual([id]);
  });

  it("the posted length is the trimmed one", async () => {
    expect(postedShape(trimmedReel(), { width: 720, height: 1280 }).duration_ms).toBe(41_500);
    expect(postedShape(reelDraft(), null).duration_ms).toBe(47_000);
  });
});
