// Leaving the flow for another page (src/components/create/shellUi.ts `leaveCreateThen`): the
// launcher's "See all in Collabs" and "Sign in" and the brief's "Back to Collabs" close the flow,
// wait for its history entries to come off, then navigate, so the new page never lands on top of
// a flow entry (a spare from a cancelled picker included).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACK_STATE_KEY } from "../../src/lib/android/backStack";

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({ prefetchQuery: async () => {} }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/collab.functions", () => ({ listBookings: () => {} }));
vi.mock("@/lib/posts.functions", () => ({ myProfile: () => {} }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: null, loading: false }) }));

const { leaveCreateThen } = await import("../../src/components/create/shellUi");
const { getCreateFlow, openCreate, setCreateEnv } =
  await import("../../src/components/create/createStore");
const { ME } = await import("./fixtures");

const FRAME_MS = 16;
const ours = { [BACK_STATE_KEY]: { t: "tok", d: 1 } };

let history: { state: unknown };

beforeEach(() => {
  vi.useFakeTimers();
  history = { state: ours };
  vi.stubGlobal("window", { history });
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => setTimeout(cb, FRAME_MS));
  setCreateEnv({ me: ME });
  openCreate();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("leaving the flow for a page", () => {
  it("closes the flow at once", () => {
    expect(getCreateFlow().s).toBe("launcher");
    leaveCreateThen(() => {});
    expect(getCreateFlow().s).toBe("closed");
  });

  it("navigates once the flow's entries are off history", () => {
    const go = vi.fn();
    leaveCreateThen(go);
    vi.advanceTimersByTime(FRAME_MS * 5);
    expect(go).not.toHaveBeenCalled();
    // The swallowed pop lands on the page under the flow.
    history.state = { key: "router" };
    vi.advanceTimersByTime(FRAME_MS);
    expect(go).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("navigates on the next frame when no flow entry is current", () => {
    history.state = null;
    const go = vi.fn();
    leaveCreateThen(go);
    vi.advanceTimersByTime(FRAME_MS);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("goes anyway after 400 ms if the entries never come off", () => {
    const go = vi.fn();
    leaveCreateThen(go);
    vi.advanceTimersByTime(380);
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(go).toHaveBeenCalledTimes(1);
  });
});
