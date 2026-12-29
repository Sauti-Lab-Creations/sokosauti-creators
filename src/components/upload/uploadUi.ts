// The upload feedback's pure decisions (spec S13 to S16 and 5.8): which job home's posting row
// speaks for, what the tray's failure block is about, how a job is read aloud, and the local post
// JustPosted shows before the server's copy arrives. The words themselves come from
// src/lib/upload/labels.ts and errors.ts; these only choose between them. Tested in
// tests/upload/uploadUi.test.ts.
import type { CSSProperties } from "react";
import { collabUnsentStatus } from "@/components/create/collabLabels";
import { profileLinkFor } from "@/lib/collab/share";
import { cssFilter, opsFor } from "@/lib/create/looks";
import { newPostInput } from "@/lib/create/postFields";
import { paidLabel } from "@/lib/paidLabel";
import type { FeedPost } from "@/lib/posts.functions";
import type { UploadErrorCode } from "@/lib/upload/errors";
import {
  announceStep,
  pctOf,
  pendingJobs,
  rowA11y,
  rowSubtitle,
  rowTitle,
} from "@/lib/upload/labels";
import { canCancel, type Job, type JobStatus } from "@/lib/upload/uploadMachine";
import { t } from "./copy";
import { showsVerifiedBadge } from "@/lib/verifiedBadge";

/** The posting row holds its "live" look this long before it turns into JustPosted (S16-a). */
export const LIVE_ROW_MS = 600;
/** Crossfades between the row and JustPosted, and the pill and the Live card. */
export const CROSSFADE_MS = 200;
/** The low tier's fades. */
export const LOW_FADE_MS = 120;
/** The check draws in this long. */
export const CHECK_MS = 240;
/** The JustPosted and Live card glow eases out over this long. */
export const GLOW_MS = 1200;

/**
 * The glow's fade: it holds until the entrance (CROSSFADE_MS) has ended, then eases out slowly
 * at first (emphasised accelerate), so the creator sees it. The low tier fades it at once.
 */
export function glowTransition(lowTier: boolean): string {
  return lowTier
    ? `opacity ${LOW_FADE_MS}ms linear`
    : `opacity ${GLOW_MS}ms cubic-bezier(0.3, 0, 0.8, 0.15) ${CROSSFADE_MS}ms`;
}
/** The Live card's one sheen. */
export const SHEEN_MS = 700;
/** The Live card stays this long unless tapped. */
export const LIVE_CARD_MS = 5000;
/** The Live card's exit. */
export const LIVE_CARD_EXIT_MS = 200;
/** JustPosted lets go of the local media this long after the server's copy replaced it. */
export const RELEASE_LOCAL_MS = 5000;

/** Whether a post with this topic shows under home's filter chip ("All" shows everything). */
export function fitsCategory(category: string, topic: string | null): boolean {
  return category === "All" || topic === category;
}

/**
 * A job's thumbnail: the prepared cover once the files are baked (create-v3 5.10: its crop, turn
 * and look, as it posts), else the picked photo's preview with the look as a CSS filter (so the
 * colours don't jump when the baked cover arrives), or the video's cover.
 */
export function jobThumb(job: Pick<Job, "local" | "thumbUrl" | "draft">): {
  url: string | null;
  filter?: string;
} {
  if (job.local?.cover) return { url: job.local.cover };
  const first = job.draft?.media[0];
  const ops = first?.type === "photo" && !first.gif ? opsFor(job.draft?.edit).ops : [];
  return ops.length ? { url: job.thumbUrl, filter: cssFilter(ops) } : { url: job.thumbUrl };
}

/**
 * The job home's posting row speaks for (S13): the one whose live moment is still on screen
 * (`heldId`), else the first job not yet live that fits the filter. Null when there is none.
 */
export function rowJobFor(jobs: Job[], category: string, heldId: string | null): Job | null {
  const held = heldId ? jobs.find((j) => j.id === heldId) : undefined;
  if (held) return held;
  return pendingJobs(jobs).find((j) => fitsCategory(category, j.topic)) ?? null;
}

/** The statuses whose spoken label is the progress ("Posting your reel, 42 percent"). */
const PROGRESS: readonly JobStatus[] = [
  "queued",
  "checking",
  "preparing",
  "uploading",
  "validating",
  "creating",
  "delivering",
];

/**
 * What a stopped or waiting post's row says, read aloud: no "tap" hint (a tap opens the tray, it
 * doesn't retry) and no "·" for TalkBack to read out.
 */
function spokenState(job: Job): string {
  switch (job.status) {
    case "paused":
      return t("a11y.paused");
    case "failed":
      return t("a11y.failed");
    case "live_unsent":
      return job.collab ? collabUnsentStatus(job.collab, "a11y") : t("a11y.failed");
    default:
      return rowSubtitle(job).replaceAll(" · ", ", ");
  }
}

/**
 * The row's and pill's spoken label: the progress while the post is moving, else what the row
 * shows (a wait, a failure), so TalkBack never reads a stale percentage for a stopped post. A live
 * post is its title.
 */
export function spokenLabel(job: Job): string {
  if (PROGRESS.includes(job.status)) return rowA11y(job);
  if (job.status === "live" || job.status === "cancelled") return rowTitle(job);
  return t("row.a11y.stopped", { title: rowTitle(job), state: spokenState(job) });
}

/** How the progress bar and ring look. */
export type BarTone = "progress" | "warning" | "idle" | "done";

/** The progress fill by tone: the gradient is the row's and pill's one accent (6.1). */
export const FILL: Record<BarTone, string> = {
  progress: "bg-gradient-primary",
  done: "bg-gradient-primary",
  warning: "bg-warning",
  idle: "bg-white/30",
};

/**
 * Where the pill and the Live card sit (S14): 16 px in from the app column's left edge, 20 px above
 * the dock (centred on the + button), moving with the dock when it hides on scroll. AppShell
 * writes `--dock-h` and `--dock-shift`.
 */
export const PILL_ANCHOR: CSSProperties = {
  left: "max(16px, calc(50% - 224px))",
  bottom: "calc(var(--dock-h, 64px) + 20px)",
  transform: "translateY(var(--dock-shift, 0px))",
  transition: "transform 300ms cubic-bezier(0.4, 0, 0.2, 1)",
};

export function barTone(job: Job): BarTone {
  switch (job.status) {
    case "live":
      return "done";
    case "reconnecting":
      return "warning";
    case "waiting_network":
    case "waiting_wifi":
    case "paused":
    case "failed":
    case "live_unsent":
    case "cancelled":
      return "idle";
    default:
      return "progress";
  }
}

/** What was last announced for a job: its progress step and status. */
export type Announced = { pct: number; status: JobStatus };

/** The statuses worth saying out loud when a job enters them. */
const SPOKEN: readonly JobStatus[] = [
  "reconnecting",
  "waiting_network",
  "waiting_wifi",
  "paused",
  "failed",
  "live",
  "live_unsent",
];

/**
 * What the status region says now, or null to stay quiet (2.5): every 25% while posting, and once
 * when the job stops, waits, fails or goes live.
 */
export function announcement(prev: Announced | null, job: Job): string | null {
  if (!prev) return null;
  if (prev.status !== job.status && SPOKEN.includes(job.status)) {
    if (job.status === "live") return rowTitle(job);
    return spokenLabel(job);
  }
  const step = announceStep(prev.pct, pctOf(job));
  return step === null || job.status === "live" ? null : t("tray.progress.a11y", { pct: step });
}

/**
 * The failure block the tray shows for a job (5.8), or null while it is working. A paused job is
 * the network block, a job waiting for a connection the offline one, and a live post the brand
 * didn't get the relay one (Send again).
 */
export function failCodeFor(job: Job): UploadErrorCode | null {
  switch (job.status) {
    case "failed":
      return job.error?.code ?? "unknown";
    case "paused":
      return "network";
    case "waiting_network":
      return "offline";
    case "live_unsent":
      return "relay";
    default:
      return null;
  }
}

/**
 * The job the Stop dialog is for, while it can still be stopped. Once the post is being created it
 * may be live: the dialog closes (with "Too late to stop") instead of offering a Stop that would
 * do nothing.
 */
export function stopTarget(jobs: Job[], id: string | null): Job | null {
  const job = id ? jobs.find((j) => j.id === id) : undefined;
  return job && canCancel(job) ? job : null;
}

/** The creator as a feed card shows them. */
export type LocalCreator = FeedPost["creator"];

/** The fields of `myProfile().profile` a local post needs. */
type ProfileLike = {
  id?: string | null;
  handle?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
  verified?: boolean | null;
  is_premium?: boolean | null;
};

/** The creator for a local post, from the signed-in creator's profile, or null when it isn't known. */
export function creatorOf(profile: ProfileLike | null | undefined): LocalCreator | null {
  if (!profile?.id || !profile.handle) return null;
  return {
    id: profile.id,
    handle: profile.handle,
    display_name: profile.display_name?.trim() || profile.handle,
    avatar_url: profile.avatar_url ?? null,
    // The badge is Premium's (src/lib/verifiedBadge.ts), as on the posts the server returns.
    verified: showsVerifiedBadge(profile),
  };
}

/**
 * The post JustPosted shows straight away (S16-a): the job's own fields, built the same way
 * createPost got them (newPostInput), with the phone's local media URLs in place of the stored
 * paths: the prepared files once there are (the baked photos and cover, create-v3 1.4 item 13),
 * else the previews. Null when the job no longer holds its media (restored after the app was
 * closed).
 */
export function localPost(job: Job, creator: LocalCreator, now = Date.now()): FeedPost | null {
  const draft = job.draft;
  const first = draft?.media[0];
  if (!draft || !first) return null;
  const local = job.local;
  const photos =
    local && first.type === "photo"
      ? local.slides
      : draft.media.flatMap((m) => (m.type === "photo" && m.previewUrl ? [m.previewUrl] : []));
  const cover = local?.cover ?? (first.type === "photo" ? first.previewUrl : job.thumbUrl);
  if (!cover) return null;
  const input = newPostInput(
    draft,
    { cover, media: first.type === "video" ? first.url : null, slides: photos },
    job.creatorName,
  );
  return {
    id: job.postId,
    type: input.type,
    title: job.post?.title ?? input.title,
    caption: job.post?.caption ?? input.caption,
    category: input.category,
    industry: input.industry,
    is_hd: input.is_hd,
    views: 0,
    cover_url: input.cover_url,
    media_url: input.media_url,
    trailer_url: input.trailer_url,
    slides: input.slides,
    collab_brand: input.collab_brand,
    // Brand work shows the verified label at once when createPost wrote its booking, as the server
    // will. Without one (0021 not applied yet, or an older SokoSauti answer) the server shows no
    // verified label either: the brand it names, in neutral words, until the server copy loads.
    paid: draft.collab
      ? job.post?.booked
        ? {
            kind: "booked",
            brand: {
              username: draft.collab.brandUsername ?? null,
              name: draft.collab.brandName,
              handle: null,
            },
            since: new Date(job.liveAt ?? now).toISOString(),
          }
        : input.collab_brand?.trim()
          ? { kind: "deal", brand: input.collab_brand.trim(), fromBooking: true }
          : null
      : paidLabel(input.collab_brand, null),
    location: input.location ?? null,
    video_normalized: input.video_normalized,
    created_at: new Date(job.liveAt ?? now).toISOString(),
    creator,
    likes: 0,
    comments: 0,
    subscribers: 0,
  };
}

/**
 * The local card's box before its media loads (create-v3 1.4 item 13): the prepared cover's own
 * shape, or a Reel's clip, so JustPosted doesn't change shape when the server's copy arrives. Null
 * when it isn't known yet.
 */
export function localRatio(job: Job | null): number | null {
  const first = job?.draft?.media[0];
  if (!job || !first) return null;
  const size = job.local ?? (first.type === "video" ? first : null);
  return size && size.width > 0 && size.height > 0 ? size.width / size.height : null;
}

/** The public profile link the first-post sheet shares, or null without a handle (S16-c). */
export function profileShareUrl(handle: string | null | undefined): string | null {
  return profileLinkFor({ handle }, null)?.url ?? null;
}
