// The "deleted" push that account deletion sends to SokoSauti's directory runs after
// delete_creator_account_data removed the creator's directory_sync_log rows. With
// logCreatorId: false it writes its log rows without the creator's id, so the deletion leaves
// no row keyed to the account. Every other push still logs the creator's id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "../billing/fakes";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return (state.db as FakeDb).client();
  },
}));

import { pushToDirectory } from "../../src/lib/directory.server";

const CREATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKER = "https://sokosauti.test/api/public/creators/directory-listing";

let db: FakeDb;
let replies: Array<{ status: number; body: string } | Error>;
let sent: Array<{ event: string; creator: Record<string, unknown> }>;

function syncLog() {
  return db.rows("directory_sync_log");
}

beforeEach(() => {
  vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test");
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "test-secret");
  // The account's data is already gone: no profile row.
  db = new FakeDb();
  state.db = db;
  replies = [];
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(WORKER);
      sent.push(JSON.parse(String(init?.body)));
      const reply = replies.shift() ?? { status: 200, body: JSON.stringify({ ok: true }) };
      if (reply instanceof Error) throw reply;
      return new Response(reply.body, { status: reply.status });
    }),
  );
  // The retry waits (1s, 3s, 9s) pass at once.
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
    run();
    return 0;
  }) as unknown as typeof setTimeout);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the deleted push after account deletion logs no creator id", () => {
  it("an accepted push: one log row, without the creator's id", async () => {
    await expect(pushToDirectory(CREATOR, "deleted", { logCreatorId: false })).resolves.toBe(true);
    expect(sent).toEqual([
      expect.objectContaining({ event: "deleted", creator: { external_id: CREATOR } }),
    ]);
    expect(syncLog()).toEqual([
      expect.objectContaining({ creator_id: null, event: "deleted", status_code: 200, attempt: 1 }),
    ]);
  });

  it("a refused push (SokoSauti's 500 for a listing with bookings) and a network error: every attempt without the id", async () => {
    replies = [
      { status: 500, body: JSON.stringify({ ok: false, code: "23503" }) },
      new TypeError("fetch failed"),
      { status: 500, body: JSON.stringify({ ok: false, code: "23503" }) },
      { status: 500, body: JSON.stringify({ ok: false, code: "23503" }) },
    ];
    await expect(pushToDirectory(CREATOR, "deleted", { logCreatorId: false })).resolves.toBe(false);
    const rows = syncLog();
    expect(rows.map((r) => r.attempt)).toEqual([1, 2, 3, 4]);
    expect(rows.every((r) => r.creator_id === null)).toBe(true);
    expect(rows.filter((r) => r.creator_id === CREATOR)).toHaveLength(0);
  });

  it("a push skipped for a missing secret logs no id either", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
    await expect(pushToDirectory(CREATOR, "deleted", { logCreatorId: false })).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(syncLog()).toEqual([expect.objectContaining({ creator_id: null, status_code: 0 })]);
  });

  it("any other push still logs the creator's id", async () => {
    await expect(pushToDirectory(CREATOR, "deleted")).resolves.toBe(true);
    expect(syncLog()).toEqual([expect.objectContaining({ creator_id: CREATOR, status_code: 200 })]);
  });
});
