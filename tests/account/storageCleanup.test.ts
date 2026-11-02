// The storage cleanup worker (/api/public/storage-cleanup). Authorized by its bearer token, it empties
// storage_cleanup_queue through the Storage API. It takes only due rows (next_attempt_at), removes
// only queued paths in the buckets on the list, drops a row once its object is gone or when a post
// still uses its path (the file stays), and keeps a failed row with an attempt and a later retry time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  admin: undefined as unknown,
  // The Vault secret storage_cleanup_token_valid compares with (null: no secret), and its calls.
  vaultSecret: null as string | null,
  rpcCalls: [] as string[],
  rpcFails: false,
  // frozen_booked_media (migration 0021): null = not applied, "fails", or the paths booked posts hold.
  frozen: null as Set<string> | "fails" | null,
  // brand_ad_paths_in_use (migration 0023): null = not applied, "fails", or the paths live copies list.
  inUse: null as Set<string> | "fails" | null,
  // release_booked_files_detail (migration 0026): null = not applied, "fails", or its jsonb answer;
  // oldRelease: release_booked_files's count (0021/0023), null = not applied.
  release: null as Record<string, number> | "fails" | null,
  oldRelease: null as number | null,
  removeCalls: [] as Array<{ bucket: string; paths: string[] }>,
  stored: new Map<string, Set<string>>(),
  flags: {
    removeFails: false,
    listFails: false,
    // Paths the storage accepts a remove for but leaves in place.
    keepAfterRemove: new Set<string>(),
    // Paths the storage rejects: any remove call that names one fails as a whole.
    rejected: new Set<string>(),
  },
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin(): unknown {
    return h.admin;
  },
}));

import { nextAttemptAt } from "../../src/lib/storage-cleanup.server";
import { Route } from "../../src/routes/api/public/storage-cleanup";

const SECRET = "storage-cleanup-secret";
const URL = "https://creators.test/api/public/storage-cleanup";
const CREATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NOW = Date.parse("2026-10-29T12:00:00Z");
const MIN = 60_000;
const DUE = "2026-10-29T11:00:00Z";

type Row = Record<string, unknown>;
type Handler = (ctx: { request: Request }) => Promise<Response>;
const POST = (Route as unknown as { options: { server: { handlers: { POST: Handler } } } }).options
  .server.handlers.POST;

function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  return slash >= 0
    ? { dir: path.slice(0, slash), name: path.slice(slash + 1) }
    : { dir: "", name: path };
}

/** A double-quoted PostgREST value, with \" and \\ unescaped. Returns the value and the end. */
function readQuoted(s: string, start: number): [string, number] {
  let out = "";
  let i = start + 1;
  while (s[i] !== '"') {
    if (i >= s.length) throw new Error(`fake or(): unterminated quote in ${s}`);
    if (s[i] === "\\") i += 1;
    out += s[i];
    i += 1;
  }
  return [out, i + 1];
}

/**
 * PostgREST's or() for the forms the worker sends: col.eq."value" and col.cs.{"value"}. A bare
 * value (no quotes) is refused, so a path with a comma or a dot cannot be split by accident.
 */
function parseOr(expr: string): (row: Row) => boolean {
  const conds: Array<(row: Row) => boolean> = [];
  let i = 0;
  while (i < expr.length) {
    const dot1 = expr.indexOf(".", i);
    const dot2 = expr.indexOf(".", dot1 + 1);
    const col = expr.slice(i, dot1);
    const op = expr.slice(dot1 + 1, dot2);
    i = dot2 + 1;
    let value: string;
    if (op === "eq" && expr[i] === '"') {
      [value, i] = readQuoted(expr, i);
      conds.push((r) => r[col] === value);
    } else if (op === "cs" && expr[i] === "{" && expr[i + 1] === '"') {
      [value, i] = readQuoted(expr, i + 1);
      if (expr[i] !== "}") throw new Error(`fake or(): one array element expected in ${expr}`);
      i += 1;
      conds.push((r) => Array.isArray(r[col]) && (r[col] as unknown[]).includes(value));
    } else {
      throw new Error(`fake or(): unsupported condition at ${expr.slice(dot1 - col.length)}`);
    }
    if (i < expr.length) {
      if (expr[i] !== ",") throw new Error(`fake or(): ',' expected in ${expr}`);
      i += 1;
    }
  }
  return (row) => conds.some((c) => c(row));
}

/** The queue and posts tables, with the query-builder calls the worker makes. */
class Db {
  tables: Record<string, Row[]> = { storage_cleanup_queue: [], posts: [] };
  postLookups: string[] = [];
  postLookupFails = false;
  queueSelectFails = false;

  client() {
    return { from: (table: string) => new Query(this, table) };
  }
}

type Result = { data: unknown; error: { message: string; code?: string } | null };

class Query implements PromiseLike<Result> {
  private op: "select" | "update" | "delete" = "select";
  private filters: Array<(r: Row) => boolean> = [];
  private orders: Array<{ col: string; asc: boolean }> = [];
  private limitN: number | null = null;
  private values: Row = {};

  constructor(
    private db: Db,
    private table: string,
  ) {}

  select(_cols?: string) {
    return this;
  }
  update(values: Row) {
    this.op = "update";
    this.values = values;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, value: unknown) {
    this.filters.push((r) => r[col] === value);
    return this;
  }
  in(col: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[col]));
    return this;
  }
  lte(col: string, value: string) {
    this.filters.push((r) => Date.parse(String(r[col])) <= Date.parse(value));
    return this;
  }
  or(expr: string) {
    if (this.table === "posts") this.db.postLookups.push(expr);
    this.filters.push(parseOr(expr));
    return this;
  }
  order(col: string, opts: { ascending?: boolean } = {}) {
    this.orders.push({ col, asc: opts.ascending !== false });
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }

  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.exec())
      .then(onfulfilled, onrejected);
  }

  // The outbox's filters (post_bookings, which only exists once 0021 is applied).
  not(_col: string, _op: string, _value: unknown) {
    return this;
  }
  is(_col: string, _value: unknown) {
    return this;
  }
  lt(_col: string, _value: unknown) {
    return this;
  }

  private exec(): Result {
    if (!(this.table in this.db.tables)) {
      return {
        data: null,
        error: { code: "PGRST205", message: `Could not find the table 'public.${this.table}'` },
      };
    }
    const all = this.db.tables[this.table] ?? [];
    const matching = all.filter((r) => this.filters.every((f) => f(r)));
    switch (this.op) {
      case "select": {
        if (this.table === "posts" && this.db.postLookupFails) {
          return { data: null, error: { message: "posts lookup down" } };
        }
        if (this.table === "storage_cleanup_queue" && this.db.queueSelectFails) {
          return { data: null, error: { message: "db down" } };
        }
        const sorted = [...matching].sort((a, b) => {
          for (const { col, asc } of this.orders) {
            const d = Date.parse(String(a[col])) - Date.parse(String(b[col]));
            if (d !== 0) return asc ? d : -d;
          }
          return 0;
        });
        const out = this.limitN == null ? sorted : sorted.slice(0, this.limitN);
        return { data: out.map((r) => ({ ...r })), error: null };
      }
      case "update":
        for (const r of matching) Object.assign(r, this.values);
        return { data: null, error: null };
      case "delete":
        this.db.tables[this.table] = all.filter((r) => !matching.includes(r));
        return { data: null, error: null };
    }
  }
}

/** A storage stand-in: remove() and list(dir, { search }) over the objects in h.stored. */
function fakeStorage() {
  return {
    from(bucket: string) {
      return {
        async remove(paths: string[]) {
          h.removeCalls.push({ bucket, paths: [...paths] });
          if (h.flags.removeFails) return { data: null, error: { message: "storage down" } };
          if (paths.some((p) => h.flags.rejected.has(p))) {
            return { data: null, error: { message: "invalid key" } };
          }
          const objects = h.stored.get(bucket) ?? new Set<string>();
          for (const p of paths) if (!h.flags.keepAfterRemove.has(p)) objects.delete(p);
          return { data: paths.map((name) => ({ name })), error: null };
        },
        async list(dir: string, opts: { search?: string; limit?: number } = {}) {
          if (h.flags.listFails) return { data: null, error: { message: "list down" } };
          const objects = h.stored.get(bucket) ?? new Set<string>();
          const data = [...objects]
            .map(splitPath)
            .filter((s) => s.dir === dir && (!opts.search || s.name.startsWith(opts.search)))
            .map((s) => ({ name: s.name }));
          return { data, error: null };
        },
      };
    },
  };
}

function setup(
  queue: Row[],
  objects: Array<[bucket: string, path: string]>,
  posts: Row[] = [],
): Db {
  const db = new Db();
  db.tables.storage_cleanup_queue = queue;
  db.tables.posts = posts;
  h.stored = new Map();
  for (const [bucket, path] of objects) {
    const set = h.stored.get(bucket) ?? new Set<string>();
    set.add(path);
    h.stored.set(bucket, set);
  }
  h.removeCalls = [];
  h.flags = {
    removeFails: false,
    listFails: false,
    keepAfterRemove: new Set(),
    rejected: new Set(),
  };
  h.vaultSecret = SECRET;
  h.rpcCalls = [];
  h.rpcFails = false;
  h.frozen = null;
  h.inUse = null;
  h.release = null;
  h.oldRelease = null;
  h.admin = Object.assign(db.client(), { storage: fakeStorage(), rpc: tokenCheck });
  return db;
}

// storage_cleanup_token_valid (migration 0016): true only for the Vault secret; false for an empty or
// over-long token or when there is no secret.
async function tokenCheck(fn: string, args: { _token?: string; p_names?: string[] }) {
  h.rpcCalls.push(fn);
  if (fn === "frozen_booked_media" && h.frozen !== null) {
    if (h.frozen === "fails") return { data: null, error: { message: "db down" } };
    return {
      data: (args.p_names ?? []).filter((p) => (h.frozen as Set<string>).has(p)),
      error: null,
    };
  }
  if (fn === "release_booked_files_detail" && h.release !== null) {
    if (h.release === "fails") return { data: null, error: { message: "db down" } };
    return { data: h.release, error: null };
  }
  if (fn === "release_booked_files" && h.oldRelease !== null) {
    return { data: h.oldRelease, error: null };
  }
  if (fn === "brand_ad_paths_in_use" && h.inUse !== null) {
    if (h.inUse === "fails") return { data: null, error: { message: "db down" } };
    return {
      data: (args.p_names ?? []).filter((p) => (h.inUse as Set<string>).has(p)),
      error: null,
    };
  }
  // Before migrations 0021 and 0023: PostgREST doesn't know their functions.
  if (fn !== "storage_cleanup_token_valid") {
    return {
      data: null,
      error: { code: "PGRST202", message: `Could not find the function public.${fn}` },
    };
  }
  if (h.rpcFails) return { data: null, error: { message: "connection refused" } };
  const token = args._token ?? "";
  const ok =
    h.vaultSecret !== null && token.length > 0 && token.length <= 512 && token === h.vaultSecret;
  return { data: ok, error: null };
}

function row(
  id: string,
  bucket: string,
  path: string,
  queuedAt: string,
  attempts = 0,
  nextAttempt: string = queuedAt,
): Row {
  return {
    id,
    bucket_id: bucket,
    path,
    queued_at: queuedAt,
    attempts,
    last_error: null,
    next_attempt_at: nextAttempt,
  };
}

function post(over: Row): Row {
  return {
    id: "p1",
    creator_id: OTHER,
    cover_url: null,
    media_url: null,
    trailer_url: null,
    slides: [],
    ...over,
  };
}

function request(secret: string | null): Request {
  const headers: Record<string, string> = {};
  if (secret !== null) headers["Authorization"] = `Bearer ${secret}`;
  return new Request(URL, { method: "POST", headers, body: "{}" });
}

const log = {
  warn: undefined as unknown as ReturnType<typeof vi.spyOn>,
  error: undefined as unknown as ReturnType<typeof vi.spyOn>,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "log").mockImplementation(() => {});
  log.warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  log.error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("storage cleanup worker: authorization", () => {
  it("answers 401 and touches nothing without the bearer token or with a wrong one", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE)],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    for (const secret of [null, "wrong-secret", "storage-cleanup-secreT"]) {
      const res = await POST({ request: request(secret) });
      expect(res.status).toBe(401);
    }
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });

  it("answers 401, not 500, for a non-ASCII token, even one as long as the secret", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE)],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    // 22 UTF-16 units like the secret, but 23 UTF-8 bytes; then a short one and a long one.
    const sameLength = "storage-cleanup-secrét";
    expect(sameLength).toHaveLength(SECRET.length);
    for (const secret of [sameLength, "é", `${SECRET}ÿ`]) {
      const res = await POST({ request: request(secret) });
      expect(res.status).toBe(401);
    }
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });

  it("answers 401 when the database has no secret (a copy without Vault)", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE)],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    h.vaultSecret = null;
    const res = await POST({ request: request(SECRET) });
    expect(res.status).toBe(401);
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });

  it("asks the database for every token it does not refuse outright, and never reads an env secret", async () => {
    setup([], []);
    vi.stubEnv("STORAGE_CLEANUP_SECRET", "env-value-is-ignored");
    expect((await POST({ request: request("env-value-is-ignored") })).status).toBe(401);
    expect(h.rpcCalls).toEqual(["storage_cleanup_token_valid"]);
  });

  it("refuses a missing or over-long token without asking the database", async () => {
    setup([], []);
    for (const secret of [null, "", "x".repeat(513)]) {
      expect((await POST({ request: request(secret) })).status).toBe(401);
    }
    expect(h.rpcCalls).toEqual([]);
  });

  it("answers 503 and touches nothing when the token check fails", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE)],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    h.rpcFails = true;
    const res = await POST({ request: request(SECRET) });
    expect(res.status).toBe(503);
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });
});

describe("storage cleanup worker: removal", () => {
  it("removes the queued objects of a creator's two path shapes and drops their rows; others' files stay", async () => {
    const db = setup(
      [
        row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z"),
        row("q2", "creator-media", `avatars/${CREATOR}/1.png`, "2026-10-01T00:00:01Z"),
      ],
      [
        ["creator-media", `${CREATOR}/posts/a.jpg`],
        ["creator-media", `avatars/${CREATOR}/1.png`],
        ["creator-media", `${OTHER}/posts/b.jpg`],
      ],
    );

    const res = await POST({ request: request(SECRET) });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      scanned: 2,
      removed: 2,
      referenced: 0,
      kept: 0,
    });
    expect([...h.stored.get("creator-media")!]).toEqual([`${OTHER}/posts/b.jpg`]);
    expect(db.tables.storage_cleanup_queue).toEqual([]);
  });

  it("never touches a bucket that is not on the list: not selected, not removed, row kept", async () => {
    const db = setup(
      [
        row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z"),
        row("q2", "private-scratch", `${CREATOR}/x.jpg`, "2026-10-01T00:00:01Z"),
      ],
      [
        ["creator-media", `${CREATOR}/posts/a.jpg`],
        ["private-scratch", `${CREATOR}/x.jpg`],
      ],
    );

    const res = await POST({ request: request(SECRET) });

    await expect(res.json()).resolves.toEqual({
      ok: true,
      scanned: 1,
      removed: 1,
      referenced: 0,
      kept: 0,
    });
    expect(h.removeCalls.map((c) => c.bucket)).toEqual(["creator-media"]);
    expect([...h.stored.get("private-scratch")!]).toEqual([`${CREATOR}/x.jpg`]);
    expect(db.tables.storage_cleanup_queue.map((r) => r.id)).toEqual(["q2"]);
  });

  it("an empty queue is a clean no-op", async () => {
    setup([], []);
    const res = await POST({ request: request(SECRET) });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      scanned: 0,
      removed: 0,
      referenced: 0,
      kept: 0,
    });
    expect(h.removeCalls).toEqual([]);
  });
});

describe("storage cleanup worker: due rows and their order", () => {
  it("takes only rows whose next_attempt_at has come; a row waiting for its retry is not touched", async () => {
    const later = new Date(NOW + 5 * MIN).toISOString();
    const db = setup(
      [
        row("due", "creator-media", `${CREATOR}/posts/a.jpg`, DUE),
        row("now", "creator-media", `${CREATOR}/posts/b.jpg`, DUE, 0, new Date(NOW).toISOString()),
        row("wait", "creator-media", `${CREATOR}/posts/c.jpg`, DUE, 3, later),
      ],
      [
        ["creator-media", `${CREATOR}/posts/a.jpg`],
        ["creator-media", `${CREATOR}/posts/b.jpg`],
        ["creator-media", `${CREATOR}/posts/c.jpg`],
      ],
    );

    const res = await POST({ request: request(SECRET) });

    await expect(res.json()).resolves.toMatchObject({ ok: true, scanned: 2, removed: 2 });
    expect(h.removeCalls.flatMap((c) => c.paths)).not.toContain(`${CREATOR}/posts/c.jpg`);
    expect(db.tables.storage_cleanup_queue).toEqual([
      expect.objectContaining({ id: "wait", attempts: 3, next_attempt_at: later }),
    ]);
  });

  it("orders by next_attempt_at, then queued_at, and takes at most 200 rows", async () => {
    const queue: Row[] = [];
    // 199 filler rows due an hour ago, then three rows that tie on next_attempt_at.
    for (let i = 0; i < 199; i++) {
      queue.push(
        row(`f${i}`, "creator-media", `${CREATOR}/f/${i}.jpg`, DUE, 0, "2026-10-29T10:00:00Z"),
      );
    }
    const tie = "2026-10-29T11:30:00Z";
    queue.push(row("late", "creator-media", `${CREATOR}/late.jpg`, "2026-10-03T00:00:00Z", 1, tie));
    queue.push(
      row("early", "creator-media", `${CREATOR}/early.jpg`, "2026-10-01T00:00:00Z", 1, tie),
    );
    queue.push(row("mid", "creator-media", `${CREATOR}/mid.jpg`, "2026-10-02T00:00:00Z", 1, tie));
    const db = setup(queue, []);

    const res = await POST({ request: request(SECRET) });

    await expect(res.json()).resolves.toMatchObject({ scanned: 200, removed: 200 });
    const paths = h.removeCalls[0]!.paths;
    expect(paths).toHaveLength(200);
    expect(paths.slice(-1)).toEqual([`${CREATOR}/early.jpg`]);
    expect(db.tables.storage_cleanup_queue.map((r) => r.id).sort()).toEqual(["late", "mid"]);
  });
});

describe("storage cleanup worker: failures keep the row and push it back", () => {
  it("computes the retry time: 10 minutes doubling per earlier attempt, at most a day", () => {
    const at = (attempts: number) => Date.parse(nextAttemptAt(attempts, NOW)) - NOW;
    expect(at(0)).toBe(10 * MIN);
    expect(at(1)).toBe(20 * MIN);
    expect(at(2)).toBe(40 * MIN);
    expect(at(7)).toBe(1280 * MIN);
    expect(at(8)).toBe(24 * 60 * MIN);
    expect(at(5000)).toBe(24 * 60 * MIN);
  });

  it("a failed remove deletes no row, records the error and the retry time, and answers 500", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE, 2)],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    h.flags.removeFails = true;

    const res = await POST({ request: request(SECRET) });

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      scanned: 1,
      removed: 0,
      referenced: 0,
      kept: 1,
    });
    expect(db.tables.storage_cleanup_queue).toEqual([
      expect.objectContaining({
        id: "q1",
        attempts: 3,
        last_error: "storage down",
        next_attempt_at: new Date(NOW + 40 * MIN).toISOString(),
      }),
    ]);
    expect([...h.stored.get("creator-media")!]).toEqual([`${CREATOR}/posts/a.jpg`]);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("kept=1"));
  });

  it("one rejected path in a batch fails only its own row: the others are retried alone and removed", async () => {
    const bad = `${CREATOR}/posts/bad.jpg`;
    const db = setup(
      [
        row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z"),
        row("q2", "creator-media", bad, "2026-10-01T00:00:01Z"),
        row("q3", "creator-media", `${CREATOR}/posts/c.jpg`, "2026-10-01T00:00:02Z"),
      ],
      [
        ["creator-media", `${CREATOR}/posts/a.jpg`],
        ["creator-media", bad],
        ["creator-media", `${CREATOR}/posts/c.jpg`],
      ],
    );
    h.flags.rejected.add(bad);

    const res = await POST({ request: request(SECRET) });

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      scanned: 3,
      removed: 2,
      referenced: 0,
      kept: 1,
    });
    expect(h.removeCalls.map((c) => c.paths)).toEqual([
      [`${CREATOR}/posts/a.jpg`, bad, `${CREATOR}/posts/c.jpg`],
      [`${CREATOR}/posts/a.jpg`],
      [bad],
      [`${CREATOR}/posts/c.jpg`],
    ]);
    expect([...h.stored.get("creator-media")!]).toEqual([bad]);
    expect(db.tables.storage_cleanup_queue).toEqual([
      expect.objectContaining({
        id: "q2",
        attempts: 1,
        last_error: "invalid key",
        next_attempt_at: new Date(NOW + 10 * MIN).toISOString(),
      }),
    ]);
  });

  it("keeps a row whose object is still listed after remove, and counts an attempt", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE)],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    h.flags.keepAfterRemove.add(`${CREATOR}/posts/a.jpg`);

    const res = await POST({ request: request(SECRET) });

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({ scanned: 1, removed: 0, kept: 1 });
    expect(db.tables.storage_cleanup_queue).toEqual([
      expect.objectContaining({
        id: "q1",
        attempts: 1,
        last_error: "object still listed after remove",
        next_attempt_at: new Date(NOW + 10 * MIN).toISOString(),
      }),
    ]);
  });

  it("a failed listing counts as still present: the row stays", async () => {
    const db = setup([row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE)], []);
    h.flags.listFails = true;

    const res = await POST({ request: request(SECRET) });

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({ scanned: 1, removed: 0, kept: 1 });
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });

  it("a failed queue select answers 500 and removes nothing", async () => {
    const db = setup([row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, DUE)], []);
    db.queueSelectFails = true;

    const res = await POST({ request: request(SECRET) });

    expect(res.status).toBe(500);
    await expect(res.text()).resolves.toBe("storage cleanup failed");
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });
});

describe("storage cleanup worker: a file a post still uses is never removed", () => {
  const path = `${CREATOR}/normalised/trailer.mp4`;

  it.each([
    ["cover_url", { cover_url: path }],
    ["media_url", { media_url: path }],
    ["trailer_url", { trailer_url: path }],
    ["one of its slides", { slides: [`${OTHER}/s1.jpg`, path] }],
  ])(
    "a post of another account uses it as %s: the file stays and the row is dropped",
    async (_, over) => {
      const db = setup(
        [
          row("q1", "creator-media", path, "2026-10-01T00:00:00Z"),
          row("q2", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:01Z"),
        ],
        [
          ["creator-media", path],
          ["creator-media", `${CREATOR}/posts/a.jpg`],
        ],
        [post(over)],
      );

      const res = await POST({ request: request(SECRET) });

      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({
        ok: true,
        scanned: 2,
        removed: 1,
        referenced: 1,
        kept: 0,
      });
      expect(h.removeCalls).toEqual([
        { bucket: "creator-media", paths: [`${CREATOR}/posts/a.jpg`] },
      ]);
      expect([...h.stored.get("creator-media")!]).toEqual([path]);
      expect(db.tables.storage_cleanup_queue).toEqual([]);
      expect(log.warn).toHaveBeenCalledWith(
        `[storage-cleanup] kept creator-media/${path}: a post still uses it`,
      );
    },
  );

  it("matches the exact path: a comma, dots and a quote in it stay literal, and a near miss does not count", async () => {
    const odd = `${CREATOR}/posts/a,b "c".jpg`;
    const db = setup(
      [row("q1", "creator-media", odd, DUE), row("q2", "creator-media", `${CREATOR}/x.jpg`, DUE)],
      [
        ["creator-media", odd],
        ["creator-media", `${CREATOR}/x.jpg`],
      ],
      [post({ media_url: odd }), post({ id: "p2", cover_url: `${CREATOR}/x.jpg.bak` })],
    );

    const res = await POST({ request: request(SECRET) });

    await expect(res.json()).resolves.toMatchObject({ removed: 1, referenced: 1, kept: 0 });
    expect(db.postLookups[0]).toBe(
      `cover_url.eq."${CREATOR}/posts/a,b \\"c\\".jpg",` +
        `media_url.eq."${CREATOR}/posts/a,b \\"c\\".jpg",` +
        `trailer_url.eq."${CREATOR}/posts/a,b \\"c\\".jpg",` +
        `slides.cs.{"${CREATOR}/posts/a,b \\"c\\".jpg"}`,
    );
    expect([...h.stored.get("creator-media")!]).toEqual([odd]);
    expect(db.tables.storage_cleanup_queue).toEqual([]);
  });

  it("a failed reference lookup removes nothing and keeps the row for a retry", async () => {
    const db = setup([row("q1", "creator-media", path, DUE, 1)], [["creator-media", path]]);
    db.postLookupFails = true;

    const res = await POST({ request: request(SECRET) });

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({ removed: 0, referenced: 0, kept: 1 });
    expect(h.removeCalls).toEqual([]);
    expect([...h.stored.get("creator-media")!]).toEqual([path]);
    expect(db.tables.storage_cleanup_queue).toEqual([
      expect.objectContaining({
        id: "q1",
        attempts: 2,
        last_error: "reference check failed: posts lookup down",
        next_attempt_at: new Date(NOW + 20 * MIN).toISOString(),
      }),
    ]);
  });
});

describe("storage cleanup worker: a booked post's files (migration 0021)", () => {
  const booked = `${CREATOR}/1700000000000-ab12c.mp4`;
  const loose = `${CREATOR}/posts/a.jpg`;

  it("keeps a file a booked post holds until its delivery is settled, and drops its row", async () => {
    const db = setup(
      [row("q1", "creator-media", booked, DUE), row("q2", "creator-media", loose, DUE)],
      [
        ["creator-media", booked],
        ["creator-media", loose],
      ],
    );
    h.frozen = new Set([booked]);
    const res = await POST({ request: request(SECRET) });
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      removed: 1,
      referenced: 1,
      kept: 0,
    });
    expect(h.removeCalls).toEqual([{ bucket: "creator-media", paths: [loose] }]);
    expect([...h.stored.get("creator-media")!]).toEqual([booked]);
    expect(db.tables.storage_cleanup_queue).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(
      `[storage-cleanup] kept creator-media/${booked}: a booked post holds it`,
    );
  });

  it("removes nothing when the booked-media check fails, and keeps every row for a retry", async () => {
    const db = setup([row("q1", "creator-media", loose, DUE)], [["creator-media", loose]]);
    h.frozen = "fails";
    const res = await POST({ request: request(SECRET) });
    expect(res.status).toBe(500);
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toMatchObject([
      { id: "q1", attempts: 1, last_error: "booked media check failed: db down" },
    ]);
  });

  it("before 0021 is applied the pass works as it did: nothing is frozen, the booked steps do nothing", async () => {
    const db = setup([row("q1", "creator-media", loose, DUE)], [["creator-media", loose]]);
    const res = await POST({ request: request(SECRET) });
    await expect(res.json()).resolves.toEqual({
      ok: true,
      scanned: 1,
      removed: 1,
      referenced: 0,
      kept: 0,
    });
    expect(db.tables.storage_cleanup_queue).toEqual([]);
    expect(h.rpcCalls).toEqual([
      "storage_cleanup_token_valid",
      "release_booked_files_detail",
      "release_booked_files",
      "frozen_booked_media",
    ]);
  });
});

describe("storage cleanup worker: the release step's counts (owner decision D7, migration 0026)", () => {
  const loose = `${CREATOR}/posts/a.jpg`;

  it("logs why the release let files go, and what it held or keeps for a brand, once a run", async () => {
    setup([row("q1", "creator-media", loose, DUE)], [["creator-media", loose]]);
    h.release = {
      released: 3,
      settled: 1,
      licence_ended: 1,
      rights_ended: 1,
      held: 2,
      waiting: 4,
      backlog: 0,
    };
    const res = await POST({ request: request(SECRET) });
    expect(res.status).toBe(200);
    expect(h.rpcCalls).toContain("release_booked_files_detail");
    expect(h.rpcCalls).not.toContain("release_booked_files");
    const lines = vi.mocked(console.log).mock.calls.map((c) => String(c[0]));
    expect(lines.filter((l) => l.startsWith("[storage-cleanup] scanned="))).toEqual([
      expect.stringContaining(
        "released=3 released_rights_ended=1 released_licence_ended=1 release_held=2 release_waiting=4 release_backlog=0",
      ),
    ]);
  });

  it("before 0026 the line says what the older step released, and zero for the rest", async () => {
    setup([row("q1", "creator-media", loose, DUE)], [["creator-media", loose]]);
    h.oldRelease = 2;
    await POST({ request: request(SECRET) });
    const lines = vi.mocked(console.log).mock.calls.map((c) => String(c[0]));
    expect(lines.join("\n")).toContain(
      "released=2 released_rights_ended=0 released_licence_ended=0 release_held=0 release_waiting=0 release_backlog=0",
    );
  });

  it("a failed release is logged and the pass goes on to empty the queue", async () => {
    const db = setup([row("q1", "creator-media", loose, DUE)], [["creator-media", loose]]);
    h.release = "fails";
    const res = await POST({ request: request(SECRET) });
    await expect(res.json()).resolves.toMatchObject({ ok: true, removed: 1 });
    expect(db.tables.storage_cleanup_queue).toEqual([]);
    expect(log.error).toHaveBeenCalledWith("[storage-cleanup] release failed", "db down");
    expect(h.rpcCalls).not.toContain("release_booked_files");
  });
});

describe("storage cleanup worker: brands' ad copies (migration 0023)", () => {
  const brand = "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1";
  const live = `${brand}/e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7/media-0-0a1b2c3d.mp4`;
  const purged = `${brand}/e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8/cover-0-0a1b2c3d.jpg`;

  it("removes a purged copy's file and keeps one a live copy still lists, without asking posts", async () => {
    const db = setup(
      [row("q1", "brand-ads", live, DUE), row("q2", "brand-ads", purged, DUE)],
      [
        ["brand-ads", live],
        ["brand-ads", purged],
      ],
    );
    h.inUse = new Set([live]);
    const res = await POST({ request: request(SECRET) });
    await expect(res.json()).resolves.toEqual({
      ok: true,
      scanned: 2,
      removed: 1,
      referenced: 1,
      kept: 0,
    });
    expect(h.removeCalls).toEqual([{ bucket: "brand-ads", paths: [purged] }]);
    expect([...h.stored.get("brand-ads")!]).toEqual([live]);
    expect(db.tables.storage_cleanup_queue).toEqual([]);
    expect(db.postLookups).toEqual([]);
    expect(h.rpcCalls).toContain("brand_ad_paths_in_use");
    expect(h.rpcCalls).not.toContain("frozen_booked_media");
    expect(log.warn).toHaveBeenCalledWith(
      `[storage-cleanup] kept brand-ads/${live}: a brand's copy holds it`,
    );
  });

  it("removes nothing from brand-ads when the copy check fails, and keeps the rows for a retry", async () => {
    const db = setup([row("q1", "brand-ads", purged, DUE)], [["brand-ads", purged]]);
    h.inUse = "fails";
    const res = await POST({ request: request(SECRET) });
    expect(res.status).toBe(500);
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toMatchObject([
      { id: "q1", attempts: 1, last_error: "brand ad copy check failed: db down" },
    ]);
  });
});
