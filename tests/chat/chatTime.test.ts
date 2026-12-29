import { describe, expect, it } from "vitest";
import { agoWords, chatDay, clockTime, shortChatTime } from "../../src/lib/chat/chatTime";

// Chat's times (creators-social SPEC §5.2, §5.4): short and day-first, never US, never the old
// "3 minutes" / "1 month" words in 10 px. Dates are built in local time, as the screen reads them.

const NOW = new Date(2026, 10, 2, 12, 0); // Mon 2 Nov 2026, 12:00
const at = (...p: [number, number, number, number?, number?]) =>
  new Date(...(p as [number, number, number, number, number]));
const minutes = (n: number) => new Date(NOW.getTime() - n * 60_000);

describe("shortChatTime", () => {
  it("now, minutes and hours", () => {
    expect(shortChatTime(minutes(0.5), NOW)).toBe("now");
    expect(shortChatTime(minutes(4), NOW)).toBe("4m");
    expect(shortChatTime(minutes(59), NOW)).toBe("59m");
    expect(shortChatTime(minutes(60), NOW)).toBe("1h");
    expect(shortChatTime(minutes(23 * 60 + 59), NOW)).toBe("23h");
  });

  it("a message from the future (a clock ahead) reads now", () => {
    expect(shortChatTime(minutes(-3), NOW)).toBe("now");
  });

  it("Yesterday, then a weekday within the week, then day-first dates", () => {
    expect(shortChatTime(at(2026, 10, 1, 9, 0), NOW)).toBe("Yesterday");
    expect(shortChatTime(at(2026, 9, 31, 9, 0), NOW)).toBe("Sat");
    expect(shortChatTime(at(2026, 9, 27, 9, 0), NOW)).toBe("Tue");
    expect(shortChatTime(at(2026, 9, 26, 9, 0), NOW)).toBe("26 Oct");
    expect(shortChatTime(at(2026, 0, 3, 9, 0), NOW)).toBe("3 Jan");
    expect(shortChatTime(at(2025, 9, 28, 9, 0), NOW)).toBe("28 Oct 2025");
  });

  it("never a US date", () => {
    expect(shortChatTime(at(2026, 4, 9, 9, 0), NOW)).toBe("9 May");
    expect(shortChatTime(at(2026, 4, 9, 9, 0), NOW)).not.toMatch(/May 9/);
  });

  it("Swahili drafts", () => {
    expect(shortChatTime(minutes(0), NOW, "sw")).toBe("sasa");
    expect(shortChatTime(minutes(4), NOW, "sw")).toBe("dk 4");
    expect(shortChatTime(minutes(120), NOW, "sw")).toBe("saa 2");
    expect(shortChatTime(at(2026, 10, 1, 9, 0), NOW, "sw")).toBe("Jana");
    expect(shortChatTime(at(2026, 9, 31, 9, 0), NOW, "sw")).toBe("Jumamosi");
    expect(shortChatTime(at(2026, 7, 28, 9, 0), NOW, "sw")).toBe("28 Ago");
  });
});

describe("a thread's day lines and run times", () => {
  it("Today, Yesterday, then weekday day month", () => {
    expect(chatDay(at(2026, 10, 2, 8, 0), NOW)).toBe("Today");
    expect(chatDay(at(2026, 10, 1, 23, 0), NOW)).toBe("Yesterday");
    expect(chatDay(at(2026, 9, 31, 10, 0), NOW)).toBe("Sat 31 Oct");
    expect(chatDay(at(2025, 9, 31, 10, 0), NOW)).toBe("Fri 31 Oct 2025");
    expect(chatDay(at(2026, 10, 2, 8, 0), NOW, "sw")).toBe("Leo");
  });

  it("clock times are 24-hour", () => {
    expect(clockTime(at(2026, 10, 2, 16, 2))).toBe("16:02");
    expect(clockTime(at(2026, 10, 2, 9, 5))).toBe("09:05");
  });

  it("spoken ages", () => {
    expect(agoWords(minutes(1), NOW)).toBe("1 minute");
    expect(agoWords(minutes(30), NOW)).toBe("30 minutes");
    expect(agoWords(minutes(120), NOW)).toBe("2 hours");
    expect(agoWords(minutes(60 * 49), NOW)).toBe("2 days");
  });
});
