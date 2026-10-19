// The marketplace-profile rule a new Premium must meet (listing-readiness.ts):
// which fields count as missing, in what order, how the refusal reads, and
// that a renewal is never held to it.
import { describe, expect, it } from "vitest";
import {
  BIO_MIN_CHARS,
  LISTING_PROFILE_COLUMNS,
  LISTING_PROFILE_SELECT,
  listingGaps,
  listingGapsMessage,
  listingGapsText,
  premiumStartGaps,
  settingsGapsHint,
  type ListingProfile,
} from "../../src/lib/billing/listing-readiness";

const NOW = new Date("2026-10-19T12:00:00.000Z");

const complete: ListingProfile = {
  display_name: "Test Creator",
  avatar_url: "https://example.supabase.co/storage/v1/object/public/creator-media/u1/a.jpg",
  bio: "Fashion and lifestyle creator based in Nairobi.",
  niche: "Fashion",
  region: "Kenya",
  city: "Nairobi",
  languages: ["English", "Swahili"],
};

const keys = (p: ListingProfile | null | undefined) => listingGaps(p).map((g) => g.key);

describe("listingGaps", () => {
  it("is empty for a complete profile", () => {
    expect(listingGaps(complete)).toEqual([]);
  });

  it("lists every field, in Settings order, for a missing or empty profile", () => {
    const all = ["avatar", "display_name", "bio", "niche", "region", "city", "languages"];
    expect(keys(null)).toEqual(all);
    expect(keys(undefined)).toEqual(all);
    expect(keys({})).toEqual(all);
  });

  it("requires a profile photo (the directory card shows it)", () => {
    expect(listingGaps({ ...complete, avatar_url: null })).toEqual([
      { key: "avatar", label: "Profile photo", anchor: "photo" },
    ]);
    expect(keys({ ...complete, avatar_url: "   " })).toEqual(["avatar"]);
  });

  it("needs a bio of at least 30 characters after trimming", () => {
    expect(BIO_MIN_CHARS).toBe(30);
    expect(keys({ ...complete, bio: "a".repeat(30) })).toEqual([]);
    expect(keys({ ...complete, bio: "a".repeat(29) })).toEqual(["bio"]);
    expect(keys({ ...complete, bio: `   ${"a".repeat(29)}     ` })).toEqual(["bio"]);
    expect(keys({ ...complete, bio: "" })).toEqual(["bio"]);
    expect(keys({ ...complete, bio: null })).toEqual(["bio"]);
  });

  it("treats whitespace-only text fields as missing", () => {
    expect(keys({ ...complete, display_name: " ", niche: "\t", region: "  ", city: "\n" })).toEqual(
      ["display_name", "niche", "region", "city"],
    );
  });

  it("needs at least one non-blank language", () => {
    expect(keys({ ...complete, languages: [] })).toEqual(["languages"]);
    expect(keys({ ...complete, languages: null })).toEqual(["languages"]);
    expect(keys({ ...complete, languages: ["  "] })).toEqual(["languages"]);
    expect(keys({ ...complete, languages: ["English"] })).toEqual([]);
  });

  it("does not require cover image or social handles", () => {
    const extra = { cover_url: null, instagram_handle: null, x_handle: null };
    expect(listingGaps({ ...complete, ...extra } as ListingProfile)).toEqual([]);
  });

  it("names the columns every caller selects", () => {
    expect([...LISTING_PROFILE_COLUMNS]).toEqual([
      "display_name",
      "avatar_url",
      "bio",
      "niche",
      "region",
      "city",
      "languages",
    ]);
    expect(LISTING_PROFILE_SELECT).toBe("display_name,avatar_url,bio,niche,region,city,languages");
  });
});

describe("listingGapsMessage", () => {
  it("keeps the existing refusal wording, with the labels in sentence case", () => {
    expect(listingGapsMessage(listingGaps({ ...complete, avatar_url: null, city: "" }))).toBe(
      "Complete your marketplace profile in Settings first: profile photo, city.",
    );
    expect(listingGapsText(listingGaps({ ...complete, bio: "short", languages: [] }))).toBe(
      "bio (at least 30 characters), at least one language",
    );
  });
});

describe("premiumStartGaps (the gate decision)", () => {
  const empty: ListingProfile = { display_name: "trojanian", bio: "" };
  const free = { plan: "free", previous_plan: null, previous_plan_ended_at: null };

  it("holds a first Premium to the profile rule", () => {
    expect(premiumStartGaps(null, empty, NOW).length).toBeGreaterThan(0);
    expect(premiumStartGaps(free, empty, NOW).map((g) => g.key)).toEqual([
      "avatar",
      "bio",
      "niche",
      "region",
      "city",
      "languages",
    ]);
    expect(premiumStartGaps(free, complete, NOW)).toEqual([]);
  });

  it("never blocks a renewal: on Premium (any state), whatever the profile", () => {
    expect(premiumStartGaps({ ...free, plan: "premium" }, empty, NOW)).toEqual([]);
    expect(premiumStartGaps({ ...free, plan: "premium" }, null, NOW)).toEqual([]);
  });

  it("never blocks a renewal within 14 days of Premium ending, but does after", () => {
    const ended = (at: string) => ({
      plan: "free",
      previous_plan: "premium",
      previous_plan_ended_at: at,
    });
    expect(premiumStartGaps(ended("2026-10-05T12:00:00.000Z"), empty, NOW)).toEqual([]);
    expect(premiumStartGaps(ended("2026-10-05T11:59:59.000Z"), empty, NOW).length).toBeGreaterThan(
      0,
    );
  });
});

describe("settingsGapsHint (where Settings fixes each gap)", () => {
  it("sends a photo-only gap to the photo tile, not the Profile form", () => {
    expect(settingsGapsHint(listingGaps({ ...complete, avatar_url: null }))).toBe(
      "profile photo. Tap your photo at the top of this page to add one.",
    );
  });

  it("names both places when the photo and form fields are missing", () => {
    expect(settingsGapsHint(listingGaps({ ...complete, avatar_url: "", city: null }))).toBe(
      "profile photo, city. Tap your photo at the top of this page to add one; the rest is in the Profile section.",
    );
  });

  it("points form-only gaps at the Profile section", () => {
    expect(settingsGapsHint(listingGaps({ ...complete, niche: " " }))).toBe(
      "niche. Add it in the Profile section.",
    );
    expect(settingsGapsHint(listingGaps({ ...complete, niche: null, city: null }))).toBe(
      "niche, city. Add them in the Profile section.",
    );
  });
});
