// Owner, 2 Nov 2026: the Premium benefits use the right words ("Verification badge") and differ for
// a creator and a brand, each list naming only what the code grants that kind
// (src/components/billing/copy.ts, AGENTS.md "Premium: what each account kind gets").
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillingView, type BillingViewProps } from "../../src/components/billing/BillingView";
import {
  freeLine,
  planCards,
  premiumBenefits,
  premiumCopy,
  premiumLosses,
  premiumNote,
} from "../../src/components/billing/copy";
import { VerifiedBadge } from "../../src/components/VerifiedBadge";
import {
  BADGE_TITLE,
  badgeCreator,
  showsVerifiedBadge,
  withBadge,
} from "../../src/lib/verifiedBadge";

const CREATOR_PREMIUM = [
  "Verification badge on your profile, posts, comments, chats and stories",
  "Your profile in the SokoSauti Creator Directory, where brands find and book creators",
  "Booking requests from brands in Collabs: accept, deliver and track each one",
  "Your rate card: your prices for photos, videos, reels and posts",
  "Paid to M-Pesa or bank when the brand approves your work",
  "A booking link to share that opens your Creator Directory profile",
];
const BRAND_PREMIUM = [
  "Verification badge on your brand profile, posts, comments, chats and stories",
];
// What the code grants only a creator: a brand is never listed (src/lib/directory.server.ts).
const CREATOR_ONLY =
  /Directory profile|in the SokoSauti Creator Directory|Booking requests|rate card|M-Pesa|booking link|Collabs/;

describe("Premium's benefit lists", () => {
  it("a creator sees exactly what Creator Premium grants", () => {
    expect(premiumBenefits("creator")).toEqual(CREATOR_PREMIUM);
    expect(premiumNote("creator")).toBeNull();
  });

  it("a brand sees exactly what Premium grants a brand: the verification badge", () => {
    expect(premiumBenefits("brand")).toEqual(BRAND_PREMIUM);
    expect(premiumBenefits("brand").join(" ")).not.toMatch(CREATOR_ONLY);
    expect(premiumNote("brand")).toBe(
      "Brand accounts aren't listed in the Creator Directory. To book creators, use Digital Creators on SokoSauti.",
    );
  });

  it("an account whose kind couldn't be read sees only what both kinds get", () => {
    expect(premiumBenefits(null)).toEqual([
      "Verification badge on your profile, posts, comments, chats and stories",
    ]);
    expect(premiumLosses(null)).toEqual(["Your verification badge"]);
    expect(freeLine(null)).toBe("Upgrade for the verification badge.");
  });

  it("uses precise words: 'Verification badge', never a tick or vague phrases", () => {
    const all = Object.values(premiumCopy.en).join(" ");
    expect(all).toContain("Verification badge");
    expect(all).not.toMatch(/blue tick|verified tick|\btick\b|collab briefs|Get listed|Be listed/i);
  });

  it("a move to Free switches off what the kind had", () => {
    expect(premiumLosses("creator")).toEqual([
      "Your verification badge",
      "Your Creator Directory profile",
      "Booking requests in Collabs and your rate card",
      "Your booking link",
    ]);
    expect(premiumLosses("brand")).toEqual(["Your verification badge"]);
  });

  it("keeps a Swahili draft for every line", () => {
    for (const key of Object.keys(premiumCopy.en) as Array<keyof typeof premiumCopy.en>) {
      expect(premiumCopy.sw[key], key).toBeTruthy();
      expect(premiumCopy.sw[key], key).not.toBe(premiumCopy.en[key]);
    }
  });

  it("names the Free plan's profile by kind", () => {
    expect(planCards("creator")[0].points).toContain("Your public creator profile");
    expect(planCards("brand")[0].points).toContain("Your public brand profile");
    expect(planCards("brand")[1].desc).toBe("Get your brand verified.");
    expect(planCards("creator")[1].desc).toBe("Get verified and get booked by brands.");
  });
});

describe("/billing's plan cards follow the account's kind (prices unchanged)", () => {
  const noop = () => undefined;
  const props = (accountKind: BillingViewProps["accountKind"]): BillingViewProps => ({
    subscription: null,
    currency: "KES",
    setCurrency: noop,
    currencies: ["KES", "USD"],
    billing: "monthly",
    setBilling: noop,
    onUpgrade: noop,
    onDowngrade: noop,
    onCancelPending: noop,
    onRenew: noop,
    onManageCard: noop,
    busy: { change: false, manage: false, confirming: false },
    now: "2026-11-02T12:00:00.000Z",
    accountKind,
  });
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ");

  it("a creator's Premium card lists Creator Premium", () => {
    const page = text(renderToStaticMarkup(<BillingView {...props("creator")} />));
    for (const line of CREATOR_PREMIUM) expect(page).toContain(line);
    expect(page).toMatch(/KES\s650/);
  });

  it("a brand's Premium card lists the badge and says brands aren't listed; same price", () => {
    const page = text(renderToStaticMarkup(<BillingView {...props("brand")} />));
    expect(page).toContain(BRAND_PREMIUM[0]);
    expect(page).toContain("Brand accounts aren't listed in the Creator Directory.");
    expect(page).toContain("Upgrade for the verification badge on your brand profile.");
    for (const creatorOnly of CREATOR_PREMIUM.slice(1)) expect(page).not.toContain(creatorOnly);
    // (M-Pesa is still named as a way to pay, in the renewal note: not a benefit.)
    expect(page).not.toMatch(/Booking requests|rate card|Paid to M-Pesa|booking link|Collabs/);
    expect(page).toMatch(/KES\s650/);
  });
});

describe("the verification badge is Premium's, for both kinds", () => {
  it("shows only while verified and Premium", () => {
    expect(showsVerifiedBadge({ verified: true, is_premium: true })).toBe(true);
    // Premium ended: migration 0010 leaves verified true; the badge goes.
    expect(showsVerifiedBadge({ verified: true, is_premium: false })).toBe(false);
    expect(showsVerifiedBadge({ verified: false, is_premium: true })).toBe(false);
    expect(
      withBadge({
        id: "u",
        handle: "h",
        display_name: "H",
        avatar_url: null,
        verified: true,
        is_premium: false,
      }),
    ).toEqual({ id: "u", handle: "h", display_name: "H", avatar_url: null, verified: false });
  });

  it("a post whose creator join is empty gets the placeholder, never a badge", () => {
    expect(badgeCreator(null)).toEqual({
      id: "",
      handle: "creator",
      display_name: "Creator",
      avatar_url: null,
      verified: false,
    });
  });

  it("its spoken name says whose it is", () => {
    expect(BADGE_TITLE).toEqual({
      creator: "Verified creator",
      brand: "Verified brand",
      unknown: "Verified",
    });
    expect(renderToStaticMarkup(<VerifiedBadge kind="brand" />)).toContain(
      'aria-label="Verified brand"',
    );
    expect(renderToStaticMarkup(<VerifiedBadge />)).toContain('aria-label="Verified creator"');
  });
});
