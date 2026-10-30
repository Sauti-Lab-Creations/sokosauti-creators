// "Choose {video} again" after a failed post (src/components/create/createStore.ts `chooseAgain`):
// a post whose createPost was sent may already be live, so it is never taken back and posted a
// second time; any other failed post opens its picker again.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../src/lib/upload/uploadMachine";

const m = vi.hoisted(() => ({ jobs: [] as Partial<Job>[], taken: [] as string[] }));

vi.mock("@/lib/upload/manager", () => ({
  uploads: () => null,
  uploadActions: {
    getJobs: () => m.jobs,
    takeDraft: (id: string) => {
      m.taken.push(id);
      return null;
    },
    dismiss: () => {},
    enqueue: () => null,
    restore: () => {},
    hasActiveJob: () => false,
    hasWorkingJob: () => false,
  },
}));

const { chooseAgain, closeCreate, getCreateFlow, setCreateEnv } =
  await import("../../src/components/create/createStore");
const { ME } = await import("./fixtures");

const failed = (over: Partial<Job>): Partial<Job> => ({
  id: "j1",
  status: "failed",
  intent: "upload",
  collab: null,
  error: { code: "killed", retryable: false },
  createSent: false,
  ...over,
});

beforeEach(() => {
  m.jobs = [];
  m.taken = [];
  setCreateEnv({ me: ME });
  closeCreate();
});

describe("choosing a failed post's media again", () => {
  it("not while the server may already have the post", () => {
    m.jobs = [failed({ createSent: true })];
    chooseAgain("j1");
    expect(m.taken).toEqual([]);
    expect(getCreateFlow().s).toBe("closed");
  });

  it("a post that never reached createPost opens its picker again", () => {
    m.jobs = [failed({ createSent: false })];
    chooseAgain("j1");
    expect(m.taken).toEqual(["j1"]);
    expect(getCreateFlow().s).toBe("picking");
  });
});
