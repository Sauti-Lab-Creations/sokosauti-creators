// What the posting row, pill, tray and Live card say about a job (spec S13 to S16). Pure, so the
// tables in the spec are tested once and every surface words a state the same way.
import {
  collabLive,
  collabLiveUnsent,
  collabRowTitle,
  collabSending,
  collabTrayDesc,
  collabUnsentStatus,
} from "@/components/create/collabLabels";
import { formatMB, formatSize, kindLabel, kindNoun } from "@/components/create/copy";
import type { PostKind } from "@/components/create/types";
import { kindPlural, t } from "@/components/upload/copy";
import { isActive, type Job } from "./uploadMachine";

/** The job's post as a noun: "reel", "video", "photo", "4 photos". */
function noun(job: Job): string {
  return kindNoun(job.kind, job.photos);
}

/** The whole-number percentage shown. */
export function pctOf(job: Job): number {
  return Math.round(job.displayPct);
}

/** "About {n} min left" and its variants, then the MB figures (S13). */
function bytesLine(job: Job): string {
  const sent = formatMB(job.sentBytes);
  const total = formatMB(job.totalBytes);
  const eta = job.etaSeconds;
  if (eta === null) return t("st.uploading.noTime", { sent, total });
  if (eta < 60) return t("st.lessThanMin", { sent, total });
  if (eta > 60 * 60) return t("st.longTime", { sent, total });
  return t("st.uploading", { sent, total, min: Math.ceil(eta / 60) });
}

/** The posting row's title (S13; S16-a once live). */
export function rowTitle(job: Job): string {
  if (job.status === "live") {
    if (job.collab) return collabLive(job.collab).title;
    return job.photos > 1
      ? t("live.row.photos", { n: job.photos })
      : t("live.row", { kind: noun(job) });
  }
  return job.collab ? collabRowTitle(job.collab) : t("row.title", { kind: noun(job) });
}

/** The posting row's subtitle by state (S13 table). */
export function rowSubtitle(job: Job): string {
  switch (job.status) {
    case "queued":
      return t("st.queued");
    case "checking":
      return t("st.checking");
    case "preparing":
      // A trimmed or muted video is being made on the phone (create-v3 5.11): the job's percent,
      // as the bar beside it shows.
      if (job.videoEdit) return t("row.preparing.video", { n: pctOf(job) });
      return job.photos > 1 && job.preparing
        ? t("st.preparingPhotos", { i: job.preparing.index + 1, n: job.preparing.count })
        : t("st.preparing");
    case "uploading":
      if (job.indeterminate) return t("st.posting");
      if (job.photos > 1) {
        return t("st.uploadingPhotos", {
          i: job.file.index + 1,
          n: job.file.count,
          sent: formatMB(job.sentBytes),
          total: formatMB(job.totalBytes),
        });
      }
      return bytesLine(job);
    case "reconnecting":
      return t("st.reconnecting");
    case "waiting_network":
      return t("st.offline", { pct: pctOf(job) });
    case "waiting_wifi":
      // The post's size, as the composer's data line said it (S5-j).
      return t("st.wifi", { size: formatSize(job.totalBytes) });
    case "validating":
    case "creating":
      return t("st.finishing");
    case "delivering":
      return job.collab ? collabSending(job.collab, "row") : t("st.finishing");
    case "live_unsent":
      return job.collab ? collabUnsentStatus(job.collab, "row") : t("st.failed");
    case "paused":
      return t("st.paused");
    case "failed":
      return t("st.failed");
    case "live":
    case "cancelled":
      return "";
  }
}

/** The row's spoken label. */
export function rowA11y(job: Job): string {
  return t("row.a11y", { kind: noun(job), pct: pctOf(job) });
}

/** How the pill's ring looks (S14). */
export type RingState = "spin" | "progress" | "paused" | "warning" | "error" | "done";

/** The jobs the row and pill speak for: everything not yet live or dismissed. */
export function pendingJobs(jobs: Job[]): Job[] {
  return jobs.filter((j) => j.status !== "live" && j.status !== "cancelled");
}

/** The pill's text, ring and percentage (S14), or null when there is nothing to show. */
export function pillState(
  jobs: Job[],
): { job: Job; text: string; ring: RingState; pct: number; offline: boolean } | null {
  const pending = pendingJobs(jobs);
  const job = pending[0];
  if (!job) return null;
  const pct = pctOf(job);
  const active = pending.filter((j) => isActive(j.status));
  if (active.length >= 2) {
    return {
      job,
      text: t("pill.many", { count: active.length, pct }),
      ring: "progress",
      pct,
      offline: false,
    };
  }
  const base = { job, pct, offline: false };
  switch (job.status) {
    case "queued":
      return { ...base, text: t("pill.queued"), ring: "spin" };
    case "checking":
      return { ...base, text: t("pill.checking"), ring: "spin" };
    case "preparing":
      // The copy path has a measure: the ring fills as it goes.
      return { ...base, text: t("pill.preparing"), ring: job.videoEdit ? "progress" : "spin" };
    case "uploading":
      return job.indeterminate
        ? { ...base, text: t("pill.postingNoPct"), ring: "spin" }
        : { ...base, text: t("pill.posting", { pct }), ring: "progress" };
    case "reconnecting":
      return { ...base, text: t("pill.reconnecting"), ring: "warning" };
    case "waiting_network":
      return { ...base, text: t("pill.offline"), ring: "paused", offline: true };
    case "waiting_wifi":
      return { ...base, text: t("pill.wifi"), ring: "paused" };
    case "validating":
    case "creating":
      return { ...base, text: t("pill.finishing"), ring: "progress" };
    case "delivering":
      return {
        ...base,
        text: job.collab ? collabSending(job.collab, "pill") : t("pill.finishing"),
        ring: "progress",
      };
    case "paused":
      return { ...base, text: t("pill.paused"), ring: "warning" };
    case "failed":
      return { ...base, text: t("pill.failed"), ring: "error" };
    case "live_unsent":
      return {
        ...base,
        text: job.collab ? collabUnsentStatus(job.collab, "pill") : t("pill.failed"),
        ring: "error",
      };
    case "live":
    case "cancelled":
      return { ...base, text: "", ring: "done" };
  }
}

/** The tray's title and description (S15). */
export function trayHeader(job: Job): { title: string; description: string } {
  const title =
    job.photos > 1
      ? t("tray.title.photos", { n: job.photos })
      : t("tray.title", { kind: noun(job) });
  const description = job.collab ? collabTrayDesc(job.collab, job.kind) : kindLabel(job.kind);
  return { title, description };
}

/** The tray's meta line: "42% · 18.4 of 43.8 MB", with the time left once it is stable (S15). */
export function trayMeta(job: Job): string {
  const vars = { pct: pctOf(job), sent: formatMB(job.sentBytes), total: formatMB(job.totalBytes) };
  const eta = job.etaSeconds;
  if (eta === null || eta > 60 * 60) return t("tray.meta", vars);
  if (eta < 60) return t("tray.meta.lessThanMin", vars);
  return t("tray.meta.time", { ...vars, min: Math.ceil(eta / 60) });
}

/** The progress bar's spoken value. */
export function progressA11y(job: Job): string {
  return t("tray.progress.a11y", { pct: pctOf(job) });
}

/**
 * The 25% step to announce, if the shown progress just reached one (25, 50, 75, 100), else null.
 * Progress is announced only at these steps (2.5).
 */
export function announceStep(prevPct: number, pct: number): number | null {
  const step = (p: number) => Math.floor(Math.max(0, Math.min(100, p)) / 25);
  return step(pct) > step(prevPct) ? step(pct) * 25 : null;
}

/** Where the Live card's View goes (S16-b). */
export type LiveTarget =
  | { to: "/" }
  | { to: "/videos"; postId: string }
  | { to: "/collaborations" };

/** The Live card (S16-b): its title, subtitle, and View target or Send again. */
export function liveCard(job: Job): {
  title: string;
  sub: string;
  view: LiveTarget | null;
  sendAgain: boolean;
} {
  if (job.status === "live_unsent" && job.collab) {
    const u = collabLiveUnsent(job.collab);
    return { title: u.title, sub: u.sub, view: null, sendAgain: true };
  }
  if (job.collab) {
    const l = collabLive(job.collab);
    return { title: l.title, sub: l.sub, view: { to: "/collaborations" }, sendAgain: false };
  }
  if (job.kind === "Video") {
    return {
      title: t("live.title"),
      sub: t("live.sub.video"),
      view: { to: "/videos", postId: job.postId },
      sendAgain: false,
    };
  }
  return {
    title: t("live.title"),
    sub:
      job.photos > 1
        ? t("live.sub.feed.photos", { n: job.photos })
        : t("live.sub.feed", { kind: noun(job) }),
    view: { to: "/" },
    sendAgain: false,
  };
}

/** The relay rate card field for a kind (R15). */
export function rateField(kind: PostKind): "reel_rate" | "photo_rate" | "video_rate" {
  if (kind === "Reel") return "reel_rate";
  if (kind === "Video") return "video_rate";
  return "photo_rate";
}

/**
 * Whether the rate nudge shows under JustPosted (S16-a item 4): a Premium creator whose rate for
 * this kind is not set, and it hasn't shown for this kind in the last 7 days (`due`).
 */
export function rateNudgeShown(input: {
  isPremium: boolean;
  kind: PostKind;
  rates: Partial<Record<"reel_rate" | "photo_rate" | "video_rate", number | null>> | null;
  due: boolean;
}): boolean {
  if (!input.isPremium || !input.due || !input.rates) return false;
  const rate = input.rates[rateField(input.kind)];
  return rate === null || rate === undefined;
}

/** The nudge's text: "Brands can book you for reels. Set your reel rate." */
export function rateNudgeText(kind: PostKind): string {
  return t("nudge.text", { kinds: kindPlural(kind), kind: kindNoun(kind) });
}
