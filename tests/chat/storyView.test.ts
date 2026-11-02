import { afterEach, describe, expect, it, vi } from "vitest";
import { shortChatTime, timeLeft } from "../../src/lib/chat/chatTime";
import {
  captionLines,
  expired,
  gestureOf,
  HOLD_MS,
  MUTED_KEY,
  PHOTO_MS,
  playedShare,
  PREV_ZONE,
  readMuted,
  saveMuted,
  SPINNER_AFTER_MS,
  SWIPE_X,
  SWIPE_Y,
  tapDir,
} from "../../src/lib/chat/storyView";

// The story viewer's rules that aren't layout (creators-social SPEC §8.2, §8.3, §8.5): every tap
// navigates (right 70 % on, left 30 % back), a hold held still never does, swipes (after a rest
// too) change person or close, photos play 6 s and videos their own length, and your own story
// says how long it has left.

describe("gestures", () => {
  const g = (dx: number, dy: number, held = false, own = false) => gestureOf({ dx, dy, held, own });

  it("a press that barely moves is a tap; a hold held still never navigates", () => {
    expect(g(0, 0)).toBe("tap");
    expect(g(8, -9)).toBe("tap");
    expect(g(0, 0, true)).toBe("none");
    expect(g(12, -10, true)).toBe("none");
    expect(g(40, 30, true)).toBe("none");
    expect(HOLD_MS).toBe(200);
  });

  it("a press that rests, then swipes, is the swipe", () => {
    expect(g(-200, 0, true)).toBe("next-person");
    expect(g(200, 0, true)).toBe("prev-person");
    expect(g(0, 300, true)).toBe("close");
    expect(g(0, -300, true, true)).toBe("viewers");
    expect(g(0, -300, true, false)).toBe("none");
  });

  it("sideways past 50 px changes person: left to the next, right to the previous", () => {
    expect(g(-(SWIPE_X + 1), 10)).toBe("next-person");
    expect(g(SWIPE_X + 1, -10)).toBe("prev-person");
    expect(g(-(SWIPE_X - 1), 0)).toBe("none");
    // Mostly vertical is never a person change.
    expect(g(-60, 80)).toBe("none");
  });

  it("down past 90 px closes; up opens Seen by on your own story only", () => {
    expect(g(10, SWIPE_Y + 1)).toBe("close");
    expect(g(10, -(SWIPE_Y + 1), false, true)).toBe("viewers");
    expect(g(10, -(SWIPE_Y + 1), false, false)).toBe("none");
    // Mostly sideways wins over a long way down.
    expect(g(120, 100)).toBe("prev-person");
  });

  it("a tap on the left 30 % goes back, anywhere else on", () => {
    expect(PREV_ZONE).toBe(0.3);
    expect(tapDir(0, 360)).toBe(-1);
    expect(tapDir(107, 360)).toBe(-1);
    expect(tapDir(108, 360)).toBe(1);
    expect(tapDir(359, 360)).toBe(1);
  });
});

describe("timing", () => {
  it("a photo plays 6 s; a video follows its own time; nothing before it starts", () => {
    expect(PHOTO_MS).toBe(6000);
    expect(playedShare(0)).toBe(0);
    expect(playedShare(3000)).toBe(0.5);
    expect(playedShare(9000)).toBe(1);
    expect(playedShare(5000, { currentTime: 3, duration: 12 })).toBe(0.25);
    expect(playedShare(5000, { currentTime: 3, duration: NaN })).toBe(0);
    expect(playedShare(5000, { currentTime: 13, duration: 12 })).toBe(1);
    expect(SPINNER_AFTER_MS).toBe(600);
  });

  it("knows a story whose 24 hours are over", () => {
    const now = Date.parse("2026-11-02T10:00:00Z");
    expect(expired("2026-11-02T09:59:59Z", now)).toBe(true);
    expect(expired("2026-11-02T10:00:01Z", now)).toBe(false);
    expect(expired(null, now)).toBe(false);
  });

  it("your own story's time left: hours counted up, then minutes, day-first words", () => {
    const now = new Date("2026-11-02T10:00:00Z");
    expect(timeLeft("2026-11-03T08:00:00Z", now)).toBe("22h");
    expect(timeLeft("2026-11-03T08:59:00Z", now)).toBe("23h");
    expect(timeLeft("2026-11-02T11:00:00Z", now)).toBe("1h");
    expect(timeLeft("2026-11-02T11:00:01Z", now)).toBe("2h");
    // A story's first hour: never "24h left".
    expect(timeLeft("2026-11-03T09:30:00Z", now)).toBe("23h");
    expect(timeLeft("2026-11-03T10:00:00Z", now)).toBe("23h");
    expect(timeLeft("2026-11-02T10:59:00Z", now)).toBe("59m");
    expect(timeLeft("2026-11-02T10:00:20Z", now)).toBe("1m");
    expect(timeLeft("2026-11-02T09:00:00Z", now)).toBe("1m");
    expect(timeLeft("2026-11-03T08:00:00Z", now, "sw")).toBe("saa 22");
    expect(timeLeft("nonsense", now)).toBe("");
  });

  it("posted + left always make the story's 24 hours (the owner's \"2h · 22h left\")", () => {
    const now = new Date("2026-11-02T10:00:00Z");
    // From an hour ago to the last hour (which counts down in minutes: "23h · 59m left").
    for (const agoMin of [60, 61, 119, 120, 121, 125, 179, 600, 1379, 1380]) {
      const posted = new Date(now.getTime() - agoMin * 60_000);
      const until = new Date(posted.getTime() + 24 * 3_600_000);
      const ago = Number(shortChatTime(posted, now).replace("h", ""));
      const left = Number(timeLeft(until, now).replace("h", ""));
      expect(ago + left, `${agoMin} min ago`).toBe(24);
    }
    const posted = new Date(now.getTime() - (120 * 60_000 + 5_000));
    const until = new Date(posted.getTime() + 24 * 3_600_000);
    expect(`${shortChatTime(posted, now)} · ${timeLeft(until, now)} left`).toBe("2h · 22h left");
  });
});

describe("captions", () => {
  it("counts about how many lines a caption takes, three at most", () => {
    expect(captionLines(null, 360)).toBe(0);
    expect(captionLines("   ", 360)).toBe(0);
    expect(captionLines("Lunch at Kariokor market", 360)).toBe(1);
    expect(captionLines("Golden hour at the Maasai Market. Swipe for the full set.", 360)).toBe(2);
    expect(captionLines("x".repeat(300), 360)).toBe(3);
  });
});

describe("sound", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("holds the viewer's choice for the session, and works without storage", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    expect(readMuted()).toBe(false);
    saveMuted(true);
    expect(store.get(MUTED_KEY)).toBe("1");
    expect(readMuted()).toBe(true);
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(readMuted()).toBe(false);
    expect(() => saveMuted(true)).not.toThrow();
  });
});
