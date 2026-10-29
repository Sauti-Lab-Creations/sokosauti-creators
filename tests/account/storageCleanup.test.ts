// The storage cleanup worker (/api/public/storage-cleanup). Authorized by its bearer token, it empties
// storage_cleanup_queue through the Storage API. It removes only queued paths in the buckets on the
// list, drops a queue row once its object is gone, and keeps the row (with the error) otherwise.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeDb } from "../billing/fakes";

const h = vi.hoisted(() => ({
  admin: undefined as unknown,
  removeCalls: [] as Array<{ bucket: string; paths: string[] }>,
  stored: new Map<string, Set<string>>(),
  flags: {
    removeFails: false,
    listFails: false,
    // Paths the storage accepts a remove for but leaves in place.
    keepAfterRemove: new Set<string>(),
  },
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin(): unknown {
    return h.admin;
  },
}));

import { Route } from "../../src/routes/api/public/storage-cleanup";

const SECRET = "storage-cleanup-secret";
const URL = "https://creators.test/api/public/storage-cleanup";
const CREATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const POST = (Route as unknown as { options: { server: { handlers: { POST: Handler } } } }).options
  .server.handlers.POST;

function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf("/");
  return slash >= 0
    ? { dir: path.slice(0, slash), name: path.slice(slash + 1) }
    : { dir: "", name: path };
}

/** A storage stand-in: remove() and list(dir, { search }) over the objects in h.stored. */
function fakeStorage() {
  return {
    from(bucket: string) {
      return {
        async remove(paths: string[]) {
          h.removeCalls.push({ bucket, paths: [...paths] });
          if (h.flags.removeFails) return { data: null, error: { message: "storage down" } };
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
  queue: Array<Record<string, unknown>>,
  objects: Array<[bucket: string, path: string]>,
): FakeDb {
  const db = new FakeDb();
  db.seed("storage_cleanup_queue", ...queue);
  h.stored = new Map();
  for (const [bucket, path] of objects) {
    const set = h.stored.get(bucket) ?? new Set<string>();
    set.add(path);
    h.stored.set(bucket, set);
  }
  h.removeCalls = [];
  h.flags = { removeFails: false, listFails: false, keepAfterRemove: new Set() };
  h.admin = Object.assign(db.client(), { storage: fakeStorage() });
  return db;
}

function row(
  id: string,
  bucket: string,
  path: string,
  queuedAt: string,
  attempts = 0,
): Record<string, unknown> {
  return {
    id,
    bucket_id: bucket,
    path,
    queued_at: queuedAt,
    attempts,
    last_error: null,
  };
}

function request(secret: string | null): Request {
  const headers: Record<string, string> = {};
  if (secret !== null) headers["Authorization"] = `Bearer ${secret}`;
  return new Request(URL, { method: "POST", headers, body: "{}" });
}

beforeEach(() => {
  vi.stubEnv("STORAGE_CLEANUP_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("storage cleanup worker: authorization", () => {
  it("answers 401 and touches nothing without the bearer token or with a wrong one", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z")],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    for (const secret of [null, "wrong-secret", "storage-cleanup-secreT"]) {
      const res = await POST({ request: request(secret) });
      expect(res.status).toBe(401);
    }
    expect(h.removeCalls).toEqual([]);
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });

  it("answers 401 when STORAGE_CLEANUP_SECRET is not configured", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z")],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    vi.stubEnv("STORAGE_CLEANUP_SECRET", undefined);
    const res = await POST({ request: request(SECRET) });
    expect(res.status).toBe(401);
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
    await expect(res.json()).resolves.toEqual({ ok: true, scanned: 2, removed: 2, kept: 0 });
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

    await expect(res.json()).resolves.toEqual({ ok: true, scanned: 1, removed: 1, kept: 0 });
    expect(h.removeCalls.map((c) => c.bucket)).toEqual(["creator-media"]);
    expect([...h.stored.get("private-scratch")!]).toEqual([`${CREATOR}/x.jpg`]);
    expect(db.tables.storage_cleanup_queue.map((r) => r.id)).toEqual(["q2"]);
  });

  it("keeps a row whose object is still listed after remove, and counts an attempt", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z")],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    h.flags.keepAfterRemove.add(`${CREATOR}/posts/a.jpg`);

    const res = await POST({ request: request(SECRET) });

    await expect(res.json()).resolves.toEqual({ ok: true, scanned: 1, removed: 0, kept: 1 });
    expect(db.tables.storage_cleanup_queue).toEqual([
      expect.objectContaining({
        id: "q1",
        attempts: 1,
        last_error: "object still listed after remove",
      }),
    ]);
  });

  it("a failed remove deletes no row and records the error", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z", 2)],
      [["creator-media", `${CREATOR}/posts/a.jpg`]],
    );
    h.flags.removeFails = true;

    const res = await POST({ request: request(SECRET) });

    await expect(res.json()).resolves.toEqual({ ok: true, scanned: 1, removed: 0, kept: 1 });
    expect(db.tables.storage_cleanup_queue).toEqual([
      expect.objectContaining({ id: "q1", attempts: 3, last_error: "storage down" }),
    ]);
    expect([...h.stored.get("creator-media")!]).toEqual([`${CREATOR}/posts/a.jpg`]);
  });

  it("a failed listing counts as still present: the row stays", async () => {
    const db = setup(
      [row("q1", "creator-media", `${CREATOR}/posts/a.jpg`, "2026-10-01T00:00:00Z")],
      [],
    );
    h.flags.listFails = true;

    const res = await POST({ request: request(SECRET) });

    await expect(res.json()).resolves.toEqual({ ok: true, scanned: 1, removed: 0, kept: 1 });
    expect(db.tables.storage_cleanup_queue).toHaveLength(1);
  });

  it("an empty queue is a clean no-op", async () => {
    setup([], []);
    const res = await POST({ request: request(SECRET) });
    await expect(res.json()).resolves.toEqual({ ok: true, scanned: 0, removed: 0, kept: 0 });
    expect(h.removeCalls).toEqual([]);
  });
});
