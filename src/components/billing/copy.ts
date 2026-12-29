// Premium's words, per account kind. Owner, 2 Nov 2026: "we can use the right words like
// verification badge and so that there's a clear difference of what a creator premium account gets
// the creator User and what the premium brand creator account gets the brand."
//
// Each list names only what the code grants that kind (traced in AGENTS.md "Premium: what each
// account kind gets"):
//  - Creator Premium: the verification badge (migration 0010's `apply_premium_to_profile`, shown
//    only while Premium, src/lib/verifiedBadge.ts); a profile in SokoSauti's Creator Directory
//    (src/lib/directory.server.ts, with a complete profile); booking requests in Collabs (Premium
//    only, src/routes/collaborations.tsx); the rate card (`ensurePremium` in
//    src/lib/collab.server.ts); payouts per booking (Collabs' payout account); the booking link
//    (src/components/account/VerifyAndPremium.tsx, src/lib/collab/share.ts).
//  - Brand Premium: the verification badge only. A brand is never listed in the Creator Directory
//    (pushToDirectory sends "deleted" for it), so no directory profile, booking requests, rate card,
//    payouts or booking link. Nothing else in the app reads Premium (no limits, credits, ranking or
//    messaging rule), so nothing else is listed for either kind.
//  - Unknown kind (the account kind couldn't be read): only what both kinds get.
// Prices and plans are in src/lib/billing/pricing.ts and don't change with the kind.
//
// The app shows English (`en`); `sw` holds Swahili drafts for the translator pass (the app's copy
// pattern, src/components/chat/copy.ts). tests/billing/premiumBenefits.test.ts pins both lists.

import type { AccountKind } from "@/lib/account-kind";

const en = {
  // The Free plan card.
  "free.desc": "Post your work and grow your audience.",
  "free.post": "Post photos, reels and videos",
  "free.profile.creator": "Your public creator profile",
  "free.profile.brand": "Your public brand profile",
  "free.profile.unknown": "Your public profile",
  "free.social": "Followers, likes and comments",

  // The Premium plan card's line under its name.
  "premium.desc.creator": "Get verified and get booked by brands.",
  "premium.desc.brand": "Get your brand verified.",
  "premium.desc.unknown": "Get verified.",

  // What Premium gives. The badge line is the same words for both kinds, with the profile named.
  "benefit.badge.creator": "Verification badge on your profile, posts, comments, chats and stories",
  "benefit.badge.brand":
    "Verification badge on your brand profile, posts, comments, chats and stories",
  "benefit.badge.unknown": "Verification badge on your profile, posts, comments, chats and stories",
  "benefit.directory":
    "Your profile in the SokoSauti Creator Directory, where brands find and book creators",
  "benefit.bookings": "Booking requests from brands in Collabs: accept, deliver and track each one",
  "benefit.rates": "Your rate card: your prices for photos, videos, reels and posts",
  "benefit.payouts": "Paid to M-Pesa or bank when the brand approves your work",
  "benefit.link": "A booking link to share that opens your Creator Directory profile",

  // Under a brand's Premium list: not a benefit, the rule.
  "brand.note":
    "Brand accounts aren't listed in the Creator Directory. To book creators, use Digital Creators on SokoSauti.",

  // The status line on Free (/billing's Current plan card, Settings' Premium card).
  "free.line.creator":
    "Upgrade for the verification badge, a Creator Directory profile and brand bookings.",
  "free.line.brand": "Upgrade for the verification badge on your brand profile.",
  "free.line.unknown": "Upgrade for the verification badge.",

  // What a move to Free switches off (the downgrade dialog).
  "loss.badge": "Your verification badge",
  "loss.directory": "Your Creator Directory profile",
  "loss.bookings": "Booking requests in Collabs and your rate card",
  "loss.link": "Your booking link",

  // Settings' Premium card on Free.
  "card.title.creator": "Be seen by brands",
  "card.title.brand": "Get your brand verified",
  "card.title.unknown": "Get verified",
} as const;

export type PremiumCopyKey = keyof typeof en;

/** Swahili drafts for the translator pass. Not shown yet: `t` reads `en`. */
const sw: Record<PremiumCopyKey, string> = {
  "free.desc": "Chapisha kazi yako na ukuze hadhira yako.",
  "free.post": "Chapisha picha, reels na video",
  "free.profile.creator": "Wasifu wako wa umma wa mtayarishi",
  "free.profile.brand": "Wasifu wa umma wa chapa yako",
  "free.profile.unknown": "Wasifu wako wa umma",
  "free.social": "Wafuasi, vipendwa na maoni",
  "premium.desc.creator": "Thibitishwa na uajiriwe na chapa.",
  "premium.desc.brand": "Thibitisha chapa yako.",
  "premium.desc.unknown": "Thibitishwa.",
  "benefit.badge.creator":
    "Beji ya uthibitisho kwenye wasifu wako, machapisho, maoni, gumzo na hadithi",
  "benefit.badge.brand":
    "Beji ya uthibitisho kwenye wasifu wa chapa yako, machapisho, maoni, gumzo na hadithi",
  "benefit.badge.unknown":
    "Beji ya uthibitisho kwenye wasifu wako, machapisho, maoni, gumzo na hadithi",
  "benefit.directory":
    "Wasifu wako kwenye Saraka ya Watayarishi ya SokoSauti, ambapo chapa hupata na kuajiri watayarishi",
  "benefit.bookings":
    "Maombi ya kuajiriwa kutoka kwa chapa ndani ya Collabs: kubali, wasilisha na fuatilia kila moja",
  "benefit.rates": "Kadi yako ya bei: bei zako za picha, video, reels na machapisho",
  "benefit.payouts": "Unalipwa kupitia M-Pesa au benki chapa ikiidhinisha kazi yako",
  "benefit.link":
    "Kiungo cha kuajiriwa cha kushiriki kinachofungua wasifu wako kwenye Saraka ya Watayarishi",
  "brand.note":
    "Akaunti za chapa haziorodheshwi kwenye Saraka ya Watayarishi. Ili kuajiri watayarishi, tumia Digital Creators kwenye SokoSauti.",
  "free.line.creator":
    "Pandisha daraja upate beji ya uthibitisho, wasifu kwenye Saraka ya Watayarishi na kazi kutoka kwa chapa.",
  "free.line.brand": "Pandisha daraja upate beji ya uthibitisho kwenye wasifu wa chapa yako.",
  "free.line.unknown": "Pandisha daraja upate beji ya uthibitisho.",
  "loss.badge": "Beji yako ya uthibitisho",
  "loss.directory": "Wasifu wako kwenye Saraka ya Watayarishi",
  "loss.bookings": "Maombi ya kuajiriwa ndani ya Collabs na kadi yako ya bei",
  "loss.link": "Kiungo chako cha kuajiriwa",
  "card.title.creator": "Onekana kwa chapa",
  "card.title.brand": "Thibitisha chapa yako",
  "card.title.unknown": "Thibitishwa",
};

export const premiumCopy = { en, sw } as const;

/** The English line for `key`. */
export function t(key: PremiumCopyKey): string {
  return en[key];
}

type Kind = AccountKind | null | undefined;
const suffix = (kind: Kind) => kind ?? "unknown";

/** What Premium gives this kind of account, in the order the cards list it. */
export function premiumBenefitKeys(kind: Kind): PremiumCopyKey[] {
  const badge = `benefit.badge.${suffix(kind)}` as PremiumCopyKey;
  if (kind !== "creator") return [badge];
  return [
    badge,
    "benefit.directory",
    "benefit.bookings",
    "benefit.rates",
    "benefit.payouts",
    "benefit.link",
  ];
}

export function premiumBenefits(kind: Kind): string[] {
  return premiumBenefitKeys(kind).map(t);
}

/** The line under a brand's Premium list; none for a creator. */
export function premiumNote(kind: Kind): string | null {
  return kind === "brand" ? t("brand.note") : null;
}

/** What a move to Free switches off for this kind. */
export function premiumLossKeys(kind: Kind): PremiumCopyKey[] {
  return kind === "creator"
    ? ["loss.badge", "loss.directory", "loss.bookings", "loss.link"]
    : ["loss.badge"];
}

export function premiumLosses(kind: Kind): string[] {
  return premiumLossKeys(kind).map(t);
}

export const freeLine = (kind: Kind) => t(`free.line.${suffix(kind)}` as PremiumCopyKey);
export const upgradeCardTitle = (kind: Kind) => t(`card.title.${suffix(kind)}` as PremiumCopyKey);

export type PlanCardCopy = {
  key: "free" | "premium";
  name: string;
  desc: string;
  points: string[];
  note: string | null;
};

/** /billing's two plan cards for this kind of account. */
export function planCards(kind: Kind): PlanCardCopy[] {
  return [
    {
      key: "free",
      name: "Free",
      desc: t("free.desc"),
      points: [
        t("free.post"),
        t(`free.profile.${suffix(kind)}` as PremiumCopyKey),
        t("free.social"),
      ],
      note: null,
    },
    {
      key: "premium",
      name: "Premium",
      desc: t(`premium.desc.${suffix(kind)}` as PremiumCopyKey),
      points: premiumBenefits(kind),
      note: premiumNote(kind),
    },
  ];
}
