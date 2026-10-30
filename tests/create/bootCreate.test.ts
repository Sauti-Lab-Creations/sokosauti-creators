// The create flow's boot after Android closed the app (src/components/create/createStore.ts
// `bootCreate`, S1-e and 5.10): when the session couldn't be read at first (an expired token whose
// refresh failed offline), the upload summary and the pending pick wait for it instead of being
// lost, and come back once it is known.
import { beforeAll, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ restored: [] as Array<string | null> }));

vi.mock("@/lib/upload/manager", () => ({
  uploads: () => null,
  uploadActions: {
    restore: (owner: string | null) => m.restored.push(owner),
    getJobs: () => [],
    hasActiveJob: () => false,
    hasWorkingJob: () => false,
  },
}));

const session = new Map<string, string>();
beforeAll(() => {
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => void session.set(k, v),
    removeItem: (k: string) => void session.delete(k),
  });
});

const { bootCreate, getCreateFlow, setCreateEnv } =
  await import("../../src/components/create/createStore");
const { PENDING_KEY, writePending } = await import("../../src/lib/create/persist");
const { ME } = await import("./fixtures");

describe("booting before the session can be read", () => {
  it("keeps the summary and the pending pick, and brings both back once the session is known", () => {
    // Amina had the camera open when Android closed the app.
    writePending({ intent: "record" }, Date.now(), ME.id);
    setCreateEnv({ me: null });
    bootCreate();
    expect(m.restored).toEqual([null]);
    expect(session.has(PENDING_KEY)).toBe(true);
    expect(getCreateFlow().s).toBe("closed");
    // Still no session: nothing more happens.
    bootCreate();
    expect(m.restored).toEqual([null]);
    // The refresh succeeded: the boot runs for her.
    setCreateEnv({ me: ME });
    bootCreate();
    expect(m.restored).toEqual([null, ME.id]);
    expect(getCreateFlow()).toMatchObject({ s: "launcher", banner: "camera" });
    expect(session.has(PENDING_KEY)).toBe(false);
    // Once per page load for a creator.
    bootCreate();
    expect(m.restored).toEqual([null, ME.id]);
  });
});
