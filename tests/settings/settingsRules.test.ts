import { describe, expect, it } from "vitest";
import {
  addLanguage,
  cleanLanguages,
  handleLock,
  isPresetNiche,
  MAX_LANGUAGES,
  passwordChecks,
  passwordStrength,
  profileForm,
  profileSavePayload,
  sameForm,
  socialForm,
  socialSavePayload,
} from "../../src/lib/settings/settings-rules";

const NOW = new Date("2026-10-19T12:00:00.000Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

describe("handleLock", () => {
  it("locks a SokoSauti brand account and a Pi-linked account", () => {
    expect(handleLock({ isBrand: true, isPi: false, handleUpdatedAt: null, now: NOW }).locked).toBe(
      true,
    );
    expect(handleLock({ isBrand: false, isPi: true, handleUpdatedAt: null, now: NOW }).locked).toBe(
      true,
    );
  });

  it("opens the username for a creator who has never changed it", () => {
    const lock = handleLock({ isBrand: false, isPi: false, handleUpdatedAt: null, now: NOW });
    expect(lock).toEqual({ locked: false, hint: "You can change your username once a month." });
  });

  it("locks it for 30 days after a change and counts the days left", () => {
    const lock = handleLock({
      isBrand: false,
      isPi: false,
      handleUpdatedAt: daysAgo(10),
      now: NOW,
    });
    expect(lock.locked).toBe(true);
    expect(lock.hint).toBe("Username can be changed once a month. Next change in 20 days.");
  });

  it("uses the singular for the last day", () => {
    const lock = handleLock({
      isBrand: false,
      isPi: false,
      handleUpdatedAt: daysAgo(29.5),
      now: NOW,
    });
    expect(lock.hint).toContain("in 1 day.");
  });

  it("reopens after 30 days, and treats an unreadable date as open", () => {
    expect(
      handleLock({ isBrand: false, isPi: false, handleUpdatedAt: daysAgo(31), now: NOW }).locked,
    ).toBe(false);
    expect(
      handleLock({ isBrand: false, isPi: false, handleUpdatedAt: "not a date", now: NOW }).locked,
    ).toBe(false);
  });
});

describe("language chips", () => {
  it("adds a trimmed language and ignores entries shorter than two letters", () => {
    expect(addLanguage([], "  Swahili ")).toEqual(["Swahili"]);
    expect(addLanguage(["English"], "k")).toEqual(["English"]);
    expect(addLanguage(["English"], "   ")).toEqual(["English"]);
  });

  it("does not add a repeat in any letter case", () => {
    expect(addLanguage(["English"], "ENGLISH")).toEqual(["English"]);
  });

  it("stops at the cap", () => {
    const full = Array.from({ length: MAX_LANGUAGES }, (_, i) => `Lang${i}`);
    expect(addLanguage(full, "French")).toHaveLength(MAX_LANGUAGES);
  });

  it("cleans a saved list the same way: trimmed, no short or repeated entries, capped", () => {
    expect(cleanLanguages([" English ", "x", "english", "Kiswahili", ""])).toEqual([
      "English",
      "Kiswahili",
    ]);
    const many = Array.from({ length: 15 }, (_, i) => `Language ${i}`);
    expect(cleanLanguages(many)).toHaveLength(MAX_LANGUAGES);
  });
});

describe("form shapes and payloads", () => {
  const profile = {
    display_name: "Ian",
    handle: "its_ian",
    bio: "I make things",
    niche: "",
    region: null,
    city: "Nairobi",
    languages: ["English"],
    x_followers: 1200,
  };

  it("reads the profile into the form, with empty strings for missing values", () => {
    const form = profileForm(profile);
    expect(form).toEqual({
      displayName: "Ian",
      handle: "its_ian",
      bio: "I make things",
      niche: "",
      region: "",
      city: "Nairobi",
      languages: ["English"],
    });
    expect(socialForm(profile).xFollowers).toBe("1200");
  });

  it("sends blank optional fields as null and cleans the languages", () => {
    const payload = profileSavePayload({
      ...profileForm(profile),
      niche: "  ",
      languages: [" Kiswahili ", "x"],
    });
    expect(payload.niche).toBeNull();
    expect(payload.region).toBeNull();
    expect(payload.languages).toEqual(["Kiswahili"]);
  });

  it("sends empty social handles and follower counts as null", () => {
    const payload = socialSavePayload({
      ...socialForm(profile),
      x: "  ",
      xFollowers: "",
    });
    expect(payload).toEqual({ x_handle: null, x_followers: null });
  });

  it("saves only the X handle and follower count", () => {
    const payload = socialSavePayload({ x: " ian_x ", xFollowers: "300" });
    expect(payload).toEqual({ x_handle: "ian_x", x_followers: 300 });
    expect(Object.keys(payload).filter((k) => /instagram|tiktok/.test(k))).toEqual([]);
  });

  it("detects unsaved changes by comparing values", () => {
    const saved = profileForm(profile);
    expect(sameForm(saved, { ...saved })).toBe(true);
    expect(sameForm(saved, { ...saved, city: "Mombasa" })).toBe(false);
  });

  it("recognises preset niches and treats anything else as a custom niche", () => {
    expect(isPresetNiche("Fashion")).toBe(true);
    expect(isPresetNiche("Sustainable fashion")).toBe(false);
  });
});

describe("password checks", () => {
  it("requires eight characters and a matching confirmation", () => {
    expect(passwordChecks("short", "short")).toEqual({
      longEnough: false,
      matches: true,
      ready: false,
    });
    expect(passwordChecks("longenough1", "longenough2")).toEqual({
      longEnough: true,
      matches: false,
      ready: false,
    });
    expect(passwordChecks("longenough1", "longenough1").ready).toBe(true);
  });

  it("does not count an empty confirmation as a match", () => {
    expect(passwordChecks("", "").matches).toBe(false);
  });

  it("grades strength from length and character kinds", () => {
    expect(passwordStrength("")).toBe(0);
    expect(passwordStrength("abc")).toBe(1);
    expect(passwordStrength("abcdefgh")).toBe(1);
    expect(passwordStrength("abcdefg1")).toBe(2);
    expect(passwordStrength("Abcdef1!gh")).toBe(2);
    expect(passwordStrength("Abcdef1!ghij")).toBe(3);
  });
});
