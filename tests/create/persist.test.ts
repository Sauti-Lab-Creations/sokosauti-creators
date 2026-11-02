// What the flow keeps on the phone (spec S1-e, S5-j, S5-k, S11, S16, 5.10): fresh enough, for the
// same booking, and nothing breaks when storage is blocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DRAFT_MAX_AGE_MS,
  PENDING_MAX_AGE_MS,
  clearCreateSession,
  clearSavedDraft,
  draftSeed,
  markNudgeShown,
  needsFirstPostAck,
  nudgeDue,
  readJustPosted,
  readLastLive,
  readSavedDraft,
  readWifiOnly,
  recoveryBanner,
  saveDraftFields,
  saveFirstPostAck,
  saveWifiOnly,
  takePending,
  writeJustPosted,
  writeLastLive,
  writePending,
} from "../../src/lib/create/persist";
import { saveLastTopic } from "../../src/lib/create/postFields";
import { collab, draft } from "./fixtures";

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

beforeEach(() => {
  vi.stubGlobal("sessionStorage", memoryStorage());
  vi.stubGlobal("localStorage", memoryStorage());
});
afterEach(() => vi.unstubAllGlobals());

describe("the pending pick (S1-e)", () => {
  it("comes back once, if under 10 minutes old, with the right banner", () => {
    writePending({ intent: "record" }, 1000);
    const p = takePending(1000 + PENDING_MAX_AGE_MS - 1);
    expect(p).toMatchObject({ intent: "record" });
    expect(recoveryBanner(p!)).toBe("camera");
    expect(takePending(1000)).toBeNull();
    writePending({ intent: "upload" }, 1000);
    expect(takePending(1000 + PENDING_MAX_AGE_MS + 1)).toBeNull();
    expect(recoveryBanner({ intent: "upload", at: 0 })).toBe("picker");
  });
});

describe("the saved caption (S5-k, 5.10)", () => {
  it("is restored under 30 minutes, for the same booking only", () => {
    saveDraftFields(draft({ caption: "Sunday market", topic: "Food" }), 0);
    expect(readSavedDraft(null, DRAFT_MAX_AGE_MS - 1)).toMatchObject({
      caption: "Sunday market",
      topic: "Food",
    });
    expect(readSavedDraft(null, DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(readSavedDraft("booking-1", 10)).toBeNull();
    clearSavedDraft();
    expect(readSavedDraft(null, 10)).toBeNull();
  });

  it("a booking's caption stays with that booking", () => {
    const c = collab();
    saveDraftFields(draft({ caption: "For Safaricom", collab: c }), 0);
    expect(readSavedDraft(null, 10)).toBeNull();
    expect(readSavedDraft(c.bookingId, 10)).toMatchObject({ caption: "For Safaricom" });
  });

  it("an empty draft is not worth restoring", () => {
    saveDraftFields(draft({ caption: "  " }), 0);
    expect(readSavedDraft(null, 10)).toBeNull();
  });
});

describe("a creator's own leftovers (shared phones)", () => {
  it("a saved caption and a pending pick come back only for the creator who left them", () => {
    saveDraftFields(draft({ caption: "Amina's caption" }), 0, "amina");
    expect(readSavedDraft(null, 10, "baraka")).toBeNull();
    expect(readSavedDraft(null, 10, null)).toBeNull();
    expect(readSavedDraft(null, 10, "amina")).toMatchObject({ caption: "Amina's caption" });
    expect(draftSeed({ me: { id: "baraka", niche: null }, collab: null, now: 10 }).caption).toBe(
      undefined,
    );
    expect(draftSeed({ me: { id: "amina", niche: null }, collab: null, now: 10 })).toMatchObject({
      caption: "Amina's caption",
      restored: true,
    });

    writePending({ intent: "upload" }, 1000, "amina");
    expect(takePending(1000, "baraka")).toBeNull();
    writePending({ intent: "upload" }, 1000, "amina");
    expect(takePending(1000, "amina")).toMatchObject({ intent: "upload" });
  });

  it("sign-out clears the caption, the pending pick and JustPosted", () => {
    saveDraftFields(draft({ caption: "Sunday market" }), 0, "amina");
    writePending({ intent: "record" }, 0, "amina");
    writeJustPosted({ id: "p1", at: 0, kind: "Reel", topic: null });
    clearCreateSession();
    expect(readSavedDraft(null, 10, "amina")).toBeNull();
    expect(takePending(10, "amina")).toBeNull();
    expect(readJustPosted(10)).toBeNull();
  });
});

describe("draftSeed", () => {
  it("a fresh id, the default topic and the remembered Wi-Fi choice", () => {
    saveWifiOnly(true);
    const a = draftSeed({ me: { niche: "Comedy" }, collab: null });
    const b = draftSeed({ me: { niche: "Comedy" }, collab: null });
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.id).not.toBe(b.id);
    expect(a).toMatchObject({ topic: "Comedy", waitForWifi: true });
    expect(a.restored).toBeUndefined();
    saveLastTopic("Travel");
    expect(draftSeed({ me: { niche: "Comedy" }, collab: null }).topic).toBe("Travel");
  });

  it("brings back a saved caption and its settings", () => {
    saveDraftFields(
      draft({ caption: "Back again", topic: null, paid: { on: true, brand: "Kiosk" } }),
      Date.now(),
    );
    expect(draftSeed({ me: { niche: "Comedy" }, collab: null })).toMatchObject({
      caption: "Back again",
      topic: null,
      paid: { on: true, brand: "Kiosk" },
      restored: true,
    });
  });
});

describe("small remembered choices", () => {
  it("Wait for Wi-Fi", () => {
    expect(readWifiOnly()).toBe(false);
    saveWifiOnly(true);
    expect(readWifiOnly()).toBe(true);
  });

  it("the first-post acknowledgement is asked once, and only with no posts", () => {
    expect(needsFirstPostAck({ postCount: 3 })).toBe(false);
    expect(needsFirstPostAck({ postCount: 0 })).toBe(true);
    saveFirstPostAck();
    expect(needsFirstPostAck({ postCount: 0 })).toBe(false);
  });

  it("the rate nudge at most once a week per kind", () => {
    expect(nudgeDue("Reel", 0)).toBe(true);
    markNudgeShown("Reel", 0);
    expect(nudgeDue("Reel", 6 * 86_400_000)).toBe(false);
    expect(nudgeDue("Photo", 6 * 86_400_000)).toBe(true);
    expect(nudgeDue("Reel", 8 * 86_400_000)).toBe(true);
  });

  it("when this phone's last post went live (the own-mode normaliser's wait)", () => {
    expect(readLastLive()).toBeNull();
    writeLastLive(123_456);
    expect(readLastLive()).toBe(123_456);
    localStorage.setItem("sokosauti.create.lastLive", "not a time");
    expect(readLastLive()).toBeNull();
  });

  it("blocked storage never throws: the acknowledgement shows every time", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    vi.stubGlobal("localStorage", blocked);
    vi.stubGlobal("sessionStorage", blocked);
    expect(needsFirstPostAck({ postCount: 0 })).toBe(true);
    expect(() => saveFirstPostAck()).not.toThrow();
    expect(takePending()).toBeNull();
    expect(() => writeLastLive()).not.toThrow();
    expect(readLastLive()).toBeNull();
    expect(draftSeed({ me: { niche: null }, collab: null })).toMatchObject({ topic: null });
  });
});
