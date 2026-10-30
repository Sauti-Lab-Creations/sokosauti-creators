// Every label that names a booking's brand, in the create flow and the upload feedback: the
// launcher's brand work, the composer's title, brief card, locked paid row and Post button, the
// mismatch card, the posting row, pill, tray, Live card and failures. One place, so a change to how
// a booked post is credited (a brand @username, the creator beside it) is made here only.
import { kindLabel, kindNoun, t, truncate } from "./copy";
import type { CollabContext, PostKind } from "./types";
import { t as tu } from "@/components/upload/copy";

/** A brand name in a title or button is cut at 18 characters. */
export const BRAND_SHORT = 18;

/** The brand as copy names it: "@kilimofresh" when SokoSauti gave its username, else its name. */
export function brandOf(collab: CollabContext): string {
  return collab.brandUsername ? `@${collab.brandUsername}` : collab.brandName;
}

/** "@kilimofresh × @amina": the label fans see on the post (AD-SPEC 2.1). */
export function collabPair(collab: CollabContext, you: string | null | undefined): string {
  return you ? `${brandOf(collab)} × @${you}` : brandOf(collab);
}

/** "Reel for Safaricom": the launcher's brand work card and the brief card's line. */
export function collabItem(collab: CollabContext, type: PostKind | "Post"): string {
  return t("launcher.brand.item", { type: kindLabel(type), brand: brandOf(collab) });
}

/** The launcher card's meta line: "SS-1A2B3C4D · 1 of 2 left". */
export function collabLauncherMeta(collab: CollabContext, left: number, count: number): string {
  return t("launcher.brand.meta", { code: collab.campaignCode, left, count });
}

/** The launcher card's spoken label. */
export function collabLauncherA11y(
  collab: CollabContext,
  type: PostKind | "Post",
  left: number,
  count: number,
): string {
  return t("launcher.brand.a11y", {
    type: kindLabel(type),
    brand: brandOf(collab),
    code: collab.campaignCode,
    left,
    count,
  });
}

/** The composer's title in collab mode, brand cut at 18 characters. */
export function collabTitle(collab: CollabContext, kind: PostKind): string {
  return t("title.collab", {
    type: kindLabel(kind),
    brand: truncate(brandOf(collab), BRAND_SHORT),
  });
}

/** The brief card (S5 item 2): its line and meta. `you` is the creator's handle. */
export function collabBrief(
  collab: CollabContext,
  kind: PostKind,
  you?: string | null,
): { eyebrow: string; line: string; meta: string } {
  return {
    eyebrow: t("brief.eyebrow"),
    line: t("brief.line", { type: kindLabel(kind), brand: brandOf(collab) }),
    meta: t("brief.meta", { code: collab.campaignCode, pair: collabPair(collab, you) }),
  };
}

/** The brief card's meta when the booking isn't funded (S5-g). */
export function collabUnfunded(collab: CollabContext): string {
  return t("brief.unfunded", { brand: brandOf(collab) });
}

/** The locked paid partnership row: the label as fans will see it. */
export function collabLocked(
  collab: CollabContext,
  you?: string | null,
): { title: string; sub: string } {
  return {
    title: t("paid.locked", { pair: collabPair(collab, you) }),
    sub: t("paid.lockedSub", { code: collab.campaignCode }),
  };
}

/** The Post button: "Deliver to Safaricom", brand cut at 18 characters. */
export function collabPostLabel(collab: CollabContext): string {
  return t("post.collab", { brand: truncate(brandOf(collab), BRAND_SHORT) });
}

/** The empty collab stage (S5-h). */
export function collabEmpty(collab: CollabContext, kind: PostKind): { title: string; sub: string } {
  const noun = kindNoun(kind);
  return {
    title: t("empty.title", { kind: noun }),
    sub: t("empty.sub", { brand: brandOf(collab), kind: noun, code: collab.campaignCode }),
  };
}

/** The mismatch card's title: "Safaricom booked a reel". */
export function collabMismatchTitle(collab: CollabContext, want: PostKind): string {
  return t("mismatch.title", { brand: brandOf(collab), kind: kindNoun(want) });
}

/** The note and snackbar after the kind was switched to fit the brief (S5-f). */
export function collabSwitched(collab: CollabContext, kind: PostKind): string {
  return t("note.switched", { type: kindLabel(kind), brand: brandOf(collab) });
}

/** The posting row's title for a delivery. */
export function collabRowTitle(collab: CollabContext): string {
  return tu("row.title.collab", { brand: brandOf(collab) });
}

/** "Sending to Safaricom…" in the row (`row`) or the pill (`pill`). */
export function collabSending(collab: CollabContext, where: "row" | "pill"): string {
  const brand = brandOf(collab);
  return where === "row" ? tu("st.delivering", { brand }) : tu("pill.delivering", { brand });
}

/**
 * A live post the brand step didn't reach, in the row (`row`), the pill (`pill`), or read aloud
 * without the tap hint (`a11y`).
 */
export function collabUnsentStatus(collab: CollabContext, where: "row" | "pill" | "a11y"): string {
  const brand = brandOf(collab);
  if (where === "a11y") return tu("a11y.unsent", { brand });
  return where === "row" ? tu("st.unsent", { brand }) : tu("pill.unsent", { brand });
}

/** The Live card and live row for a delivery. */
export function collabLive(collab: CollabContext): { title: string; sub: string } {
  return {
    title: tu("live.title.collab", { brand: brandOf(collab) }),
    sub: tu("live.sub.collab", { code: collab.campaignCode, brand: brandOf(collab) }),
  };
}

/** Posted, but the brand step failed (`live_unsent`). */
export function collabLiveUnsent(collab: CollabContext): { title: string; sub: string } {
  return {
    title: tu("live.title.unsent", { brand: brandOf(collab) }),
    sub: tu("live.sub.unsent"),
  };
}

/** The failure title when the booking isn't funded. */
export function collabUnfundedFailure(collab: CollabContext): string {
  return tu("fail.unfunded.title", { brand: brandOf(collab) });
}

/** The tray's description line for a delivery: "Reel for Safaricom". */
export function collabTrayDesc(collab: CollabContext, kind: PostKind): string {
  return tu("tray.desc.collab", { type: kindLabel(kind), brand: brandOf(collab) });
}
