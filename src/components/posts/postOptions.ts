// What Post options and the Delete sheet know about a post, and the choices they offer (create-v3
// 3.2 to 3.5). Pure: the rows, the header's status line, the post's link and the cache update after
// a delete are pinned by tests/posts/postOptions.test.ts. Owner only: everyone else keeps Report.
// No row ever sells anything (no boost, promote or upgrade), on the web or in the Android app.
import type { OwnerBooking } from "@/lib/booked-posts.server";
import { brandWord, liveBooking, postKind } from "@/lib/bookedPostCopy";
import type { PaidLabel } from "@/lib/paidLabel";
import type { FeedPost } from "@/lib/posts.functions";
import { postPath } from "@/lib/vocabulary";
import { t } from "./copy";

/** Where Post options were opened from (analytics `post_menu_open`). */
export type PostSurface = "home" | "sheet" | "videos" | "grid" | "profile";

/** The post the sheets act on, as the surface that opened them holds it. */
export type PostTarget = {
  id: string;
  /** posts.type: Photo, Reel, Video or Write. */
  type: string;
  /** A carousel's photo count; 0 or 1 for anything else. */
  slideCount: number;
  caption: string;
  /**
   * The caption above is the stored one (a feed post, MyPost). A public profile's tile only has
   * the title: Edit caption then starts from getPostManageInfo's caption.
   */
  captionExact?: boolean;
  createdAt: string;
  coverUrl: string;
  paid: PaidLabel;
  /** The booking when the surface has it (the profile grid); undefined: ask the server. */
  booking?: OwnerBooking | null;
  /** The counts when the surface has them (a FeedPost); else they come with getPostManageInfo. */
  likes?: number;
  comments?: number;
  /** The creator's handle: the paid label's "@brand × @you", and the profile page to refresh. */
  handle: string | null;
};

/** A feed card's post (Home, JustPosted, the post sheet, Videos). */
export function targetFromFeed(post: FeedPost): PostTarget {
  return {
    id: post.id,
    type: post.type,
    slideCount: post.slides?.length ?? 0,
    caption: post.caption ?? "",
    captionExact: true,
    createdAt: post.created_at,
    coverUrl: post.cover_url,
    paid: post.paid ?? null,
    likes: post.likes,
    comments: post.comments,
    handle: post.creator.handle,
  };
}

/** A profile grid tile's post: MyPost carries its booking; a public profile's row doesn't. */
export function targetFromTile(
  post: {
    id: string;
    type: string;
    title: string;
    /** MyPost's stored caption; a public profile's row has none. */
    caption?: string;
    cover_url: string;
    created_at: string;
    collab_brand: string | null;
    paid?: PaidLabel;
    slideCount?: number;
    booking?: OwnerBooking | null;
  },
  handle: string | null,
): PostTarget {
  return {
    id: post.id,
    type: post.type,
    slideCount: post.slideCount ?? 0,
    caption: post.caption ?? post.title ?? "",
    captionExact: post.caption !== undefined,
    createdAt: post.created_at,
    coverUrl: post.cover_url,
    paid:
      post.paid !== undefined
        ? post.paid
        : post.collab_brand?.trim()
          ? { kind: "deal", brand: post.collab_brand.trim() }
          : null,
    ...(post.booking !== undefined ? { booking: post.booking } : {}),
    handle,
  };
}

/** "3 Nov": a post's day, as the tiles and Post options show it. */
export function postDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** The post's link: a reel (stored Video) opens on /reels, anything else over Home (1.5 `?p=`). */
export function postLink(origin: string, post: { id: string; type: string }): string {
  return `${origin}${postPath(post)}`;
}

/** "Approved by @kilimofresh · 5 Nov" without a date it doesn't know. */
function dated(text: string): string {
  return text.replace(/ · $/, "");
}

/** The booking's status line in Post options' header (AD-SPEC 2.4 wording), or null. */
export function bookingStatus(booking: OwnerBooking | null | undefined): string | null {
  if (!liveBooking(booking)) return null;
  const brand = brandWord(booking.brand);
  if (booking.bookingState === "paid") {
    return dated(t("status.paid", { date: postDate(booking.paidAt) }));
  }
  switch (booking.reviewStatus) {
    case "approved":
    case "launched":
      return dated(t("status.approved", { brand, date: postDate(booking.reviewedAt) }));
    case "revision_requested":
      return t("status.changes", { brand });
    case "replaced":
    case "withdrawn":
      return null;
    default:
      return booking.deliveryStatus === "delivered" || booking.reviewStatus !== "none"
        ? t("status.sent", { brand })
        : t("status.notSent", { brand });
  }
}

/** Post options' header: "Reel · Posted 3 Nov", then the status, the deal, or the caption. */
export function optionsHeader(
  target: Pick<PostTarget, "type" | "slideCount" | "createdAt" | "caption" | "paid">,
  booking: OwnerBooking | null | undefined,
): { line1: string; line2: string } {
  const line1 = dated(
    t("options.header", { kind: postKind(target), date: postDate(target.createdAt) }),
  );
  const status = bookingStatus(booking);
  if (status) return { line1, line2: status };
  if (target.paid?.kind === "deal") {
    return { line1, line2: t("options.deal", { brand: target.paid.brand }) };
  }
  const first = target.caption
    .split("\n")
    .find((l) => l.trim())
    ?.trim();
  return { line1, line2: first || t("options.noCaption") };
}

export type OptionRowId = "share" | "copy" | "editCaption" | "collabs" | "delete";

export type OptionRow = {
  id: OptionRowId;
  label: string;
  subtitle: string | null;
  /** aria-disabled, with the subtitle saying why. */
  disabled: boolean;
};

/** What Delete will do to the booking, under the Delete row. */
function deleteSubtitle(booking: OwnerBooking | null | undefined): string | null {
  if (!liveBooking(booking)) return null;
  const brand = brandWord(booking.brand);
  if (booking.reviewStatus === "approved" || booking.reviewStatus === "launched") {
    // Licence v2: the brand can still run what it approved as its own ad, never "keeps a copy".
    return t(booking.adLicence ? "options.delete.keptAd" : "options.delete.kept", { brand });
  }
  const before =
    booking.reviewStatus === "pending_review" || booking.reviewStatus === "revision_requested";
  return before && booking.bookingState === "open" ? t("options.delete.withdraw", { brand }) : null;
}

/**
 * Post options' rows, top to bottom (3.2): Share, Copy link, Edit caption (CAPTION_EDIT; locked
 * while a booking is open or paid, and offline), Open in Collabs for a booked post, then Delete.
 */
export function optionRows(o: {
  booking: OwnerBooking | null | undefined;
  online: boolean;
  captionEdit: boolean;
}): OptionRow[] {
  const rows: OptionRow[] = [
    { id: "share", label: t("options.share"), subtitle: null, disabled: false },
    { id: "copy", label: t("options.copy"), subtitle: null, disabled: false },
  ];
  const booked = liveBooking(o.booking) ? o.booking : null;
  if (o.captionEdit) {
    const locked = booked
      ? t("options.editCaption.locked", { brand: brandWord(booked.brand) })
      : null;
    const offline = o.online ? null : t("options.offline");
    rows.push({
      id: "editCaption",
      label: t("options.editCaption"),
      subtitle: locked ?? offline,
      disabled: !!(locked ?? offline),
    });
  }
  if (booked)
    rows.push({ id: "collabs", label: t("options.collabs"), subtitle: null, disabled: false });
  rows.push({
    id: "delete",
    label: t("options.delete"),
    subtitle: deleteSubtitle(o.booking),
    disabled: false,
  });
  return rows;
}

/** Whether the signed-in person sees Post options for a post (else Report, as today). */
export function ownsPost(userId: string | null | undefined, creatorId: string | null | undefined) {
  return !!userId && !!creatorId && userId === creatorId;
}

/**
 * A cached query's data without the deleted post (3.5 item 1): a list of posts, a feed page
 * ({ posts }), or one post (which becomes null). Anything else comes back as it was.
 */
export function dropPost<T>(data: T, id: string): T {
  if (Array.isArray(data)) {
    return (
      data.some((p) => (p as { id?: unknown } | null)?.id === id)
        ? data.filter((p) => (p as { id?: unknown } | null)?.id !== id)
        : data
    ) as T;
  }
  if (data && typeof data === "object") {
    const page = data as { posts?: unknown; id?: unknown };
    if (Array.isArray(page.posts)) {
      const posts = dropPost(page.posts, id);
      return (posts === page.posts ? data : { ...data, posts }) as T;
    }
    if (page.id === id) return null as T;
  }
  return data;
}

/**
 * A cached query's data with one post's caption edited (3.7): a list of posts, a feed page
 * ({ posts }), a profile ({ posts_list }), or one post (or its manage info, which has no id). Other
 * data comes back as it was; data that doesn't hold the post is the same object.
 */
export function patchPost<T>(data: T, id: string, patch: Record<string, unknown>): T {
  const one = (p: unknown) =>
    (p as { id?: unknown } | null)?.id === id ? { ...(p as object), ...patch } : p;
  if (Array.isArray(data)) {
    return (
      data.some((p) => (p as { id?: unknown } | null)?.id === id) ? data.map(one) : data
    ) as T;
  }
  if (data && typeof data === "object") {
    const page = data as { posts?: unknown; posts_list?: unknown; id?: unknown };
    if (Array.isArray(page.posts)) {
      const posts = patchPost(page.posts, id, patch);
      return (posts === page.posts ? data : { ...data, posts }) as T;
    }
    if (Array.isArray(page.posts_list)) {
      const list = patchPost(page.posts_list, id, patch);
      return (list === page.posts_list ? data : { ...data, posts_list: list }) as T;
    }
    if (page.id === id) return { ...data, ...patch } as T;
  }
  return data;
}
