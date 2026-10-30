// What pauses feed reels and the video normaliser (src/components/create/createStore.ts
// `isUploadBusy`, spec 2.5 and 5.9): the flow being open, or an upload using the network or the
// CPU now. A post that is paused, or waiting for a connection or for Wi-Fi, uses neither, so the
// feed keeps playing until the creator retries or the phone joins Wi-Fi.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ active: false, working: false }));

vi.mock("@/lib/upload/manager", () => ({
  uploads: () => null,
  uploadActions: {
    hasActiveJob: () => m.active,
    hasWorkingJob: () => m.working,
    getJobs: () => [],
  },
}));

const { closeCreate, isUploadBusy, openCreate, setCreateEnv } =
  await import("../../src/components/create/createStore");
const { ME } = await import("./fixtures");

beforeEach(() => {
  setCreateEnv({ me: ME });
  closeCreate();
});

describe("isUploadBusy", () => {
  it("a post paused or waiting for Wi-Fi doesn't stop the feed", () => {
    m.active = true;
    m.working = false;
    expect(isUploadBusy()).toBe(false);
  });

  it("a post being sent does, and so does the open flow", () => {
    m.active = true;
    m.working = true;
    expect(isUploadBusy()).toBe(true);
    m.active = false;
    m.working = false;
    openCreate();
    expect(isUploadBusy()).toBe(true);
  });
});
