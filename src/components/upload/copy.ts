// Every string the upload feedback shows after Post: the posting row, pill, tray, live moment and
// failures (spec S13 to S16, 5.8 and 5.10), and the background normaliser's (create-v3 8.4). Same shape and rules as src/components/create/copy.ts;
// tests/create/copy.test.ts checks every `t("...")` in src/components/upload and src/lib/upload
// against this file, placeholders included.
import type { PostKind } from "@/components/create/types";
import { fill, type CopyVars } from "@/components/create/copy";
import { kindNouns } from "@/lib/vocabulary";

const en = {
  // S13. Posting row
  "row.title": "Posting your {kind}",
  "row.title.collab": "Delivering to {brand}",
  "row.a11y": "Posting your {kind}, {pct} percent. Double-tap for details.",
  // A stopped or waiting post, read aloud: the row's title, then its state without the tap hint.
  "row.a11y.stopped": "{title}. {state}. Double-tap for details.",
  "a11y.paused": "Post paused",
  "a11y.failed": "Not posted",
  "a11y.unsent": "Live, but not sent to {brand}",
  "st.queued": "Waiting to post · after your other post",
  "st.checking": "Checking the booking…",
  "st.preparing": "Preparing…",
  "st.preparingPhotos": "Preparing photo {i} of {n}",
  // create-v3 5.11: a trimmed or muted video being made on the phone (the job's percent).
  "row.preparing.video": "Preparing video · {n}%",
  // The time left leads, so a narrow row only ever cuts the MB figures (the tray shows them).
  "st.uploading": "About {min} min left · {sent} of {total} MB",
  "st.uploading.noTime": "{sent} of {total} MB",
  "st.lessThanMin": "Less than a minute left · {sent} of {total} MB",
  "st.longTime": "This may take a while · {sent} of {total} MB",
  "st.uploadingPhotos": "Photo {i} of {n} · {sent} of {total} MB",
  "st.posting": "Posting…",
  "st.reconnecting": "Reconnecting…",
  "st.offline": "Waiting for a connection · {pct}%",
  "st.wifi": "Waiting for Wi-Fi · {size}",
  "st.useData": "Use data",
  "st.finishing": "Almost done…",
  "st.delivering": "Sending to {brand}…",
  "st.unsent": "Live, but not sent to {brand} · tap for details",
  "st.paused": "Post paused · tap to retry",
  "st.failed": "Not posted · tap for details",

  // S14. Floating pill
  "pill.queued": "Waiting to post",
  "pill.checking": "Checking the booking…",
  "pill.preparing": "Preparing…",
  "pill.posting": "Posting · {pct}%",
  "pill.postingNoPct": "Posting…",
  "pill.reconnecting": "Reconnecting…",
  "pill.offline": "Waiting for connection",
  "pill.wifi": "Waiting for Wi-Fi",
  "pill.finishing": "Finishing…",
  "pill.delivering": "Sending to {brand}…",
  "pill.unsent": "Not sent to {brand} · Tap for details",
  "pill.paused": "Post paused · Tap to retry",
  "pill.failed": "Couldn't post · Tap for details",
  "pill.many": "Posting {count} · {pct}%",

  // S15. Upload tray
  "tray.title": "Posting your {kind}",
  "tray.title.photos": "Posting {n} photos",
  "tray.desc.collab": "{type} for {brand}",
  "tray.meta": "{pct}% · {sent} of {total} MB",
  "tray.meta.time": "{pct}% · {sent} of {total} MB · about {min} min left",
  "tray.meta.lessThanMin": "{pct}% · {sent} of {total} MB · less than a minute left",
  "tray.progress.a11y": "{pct} percent posted",
  "tray.wifiOnly": "Post on Wi-Fi only",
  "tray.wifiOnly.sub": "Pauses on mobile data and continues on Wi-Fi.",
  "tray.stop": "Stop posting",
  "stop.title": "Stop posting?",
  "stop.body": "This post won't be shared.",
  "stop.keep": "Keep posting",
  "stop.stop": "Stop",
  "stop.tooLate": "Too late to stop: it's being posted",
  "tray.list.title": "Your posts",
  "tray.more": "Other posts",

  // S16. Live moment
  "live.row": "Your {kind} is live",
  "live.row.photos": "Your {n} photos are live",
  "just.eyebrow": "JUST POSTED",
  "just.video": "Your reel is live in Reels",
  "just.view": "View",
  "nudge.text": "Brands can book you for {kinds}. Set your {kind} rate.",
  "nudge.cta": "Set rate",
  "live.view": "View",
  "live.title": "You're live",
  "live.sub.feed": "Your {kind} is on the home feed",
  "live.sub.feed.photos": "Your {n} photos are on the home feed",
  "live.sub.video": "Your reel is in Reels",
  "live.title.collab": "Delivered to {brand}",
  "live.sub.collab": "{code} · Waiting for {brand} to approve",
  "live.title.unsent": "Posted, but not sent to {brand}",
  "live.sub.unsent": "Send it to complete the booking.",
  "live.sendAgain": "Send again",
  "first.title": "You're live on SokoSauti",
  "first.body":
    "Brands looking for creators can now see your work. Share your profile to get your first views.",
  "first.share": "Share your profile",
  "first.copied": "Link copied",
  "first.done": "Done",

  // 5.11. The booking row on Collabs while its delivery is under way
  "collabs.delivering": "Delivering…",

  // 5.8. Failures (the tray's failure block)
  "fail.network.title": "Your {kind} isn't posted yet",
  "fail.network.title.photos": "Your {n} photos aren't posted yet",
  "fail.network.body":
    "The connection dropped at {pct}%. We'll keep trying while SokoSauti is open.",
  "fail.retry": "Retry now",
  "fail.retryWifi": "Retry on Wi-Fi",
  "fail.offline.title": "You're offline",
  "fail.offline.body": "We'll post it as soon as you're back online.",
  "fail.large.title": "This file is over the upload limit",
  "fail.large.body":
    "SokoSauti takes videos up to {limit}. Export a smaller version (1080p) and try again.",
  "fail.choose": "Choose another file",
  "fail.discard": "Discard",
  "fail.bad.title": "We couldn't post this file",
  "fail.bad.body":
    "SokoSauti couldn't read this {kind}. Save it as MP4 in your editor and try again.",
  "error.photoBlack": "We couldn't prepare this photo on this phone.",
  "fail.bad.body.photo":
    "SokoSauti couldn't read this photo. Save it as a JPG, or choose another photo.",
  "fail.mod.title": "Links aren't allowed in captions",
  "fail.mod.body": "Remove the link and post again.",
  "fail.edit": "Edit post",
  "fail.susp.title": "You can't post right now",
  "fail.susp.body":
    "Your account is suspended. If you think this is a mistake, email support@sokosauti.com.",
  "fail.email": "Email support",
  "fail.auth.title": "Sign in again to finish posting",
  "fail.auth.body": "Your session ended. Sign in and we'll finish posting.",
  "fail.signin": "Sign in",
  "fail.unfunded.title": "{brand} hasn't funded this booking yet",
  "fail.unfunded.body": "Nothing was posted. You can deliver once it's paid.",
  "fail.closed.title": "Uploads for this booking are closed",
  "fail.closed.body": "{brand}'s booking ended or was refunded. Nothing was posted.",
  "fail.closed.body.plain": "The booking ended or was refunded. Nothing was posted.",
  "fail.full.title": "{brand} already has every {kind} they booked",
  "fail.full.body": "Nothing was posted. Check the booking in Collabs.",
  "fail.openCollabs": "Open Collabs",
  "fail.unknown.title": "Something went wrong on our side",
  "fail.unknown.body": "Your post is saved on this phone. Try again in a minute.",
  // create-v3 5.11: the copy path (Trim and Sound) failed. Nothing was uploaded.
  "err.edit_failed.title": "Couldn't trim your video",
  // Sound off alone: the same failure, without the word trim.
  "err.edit_failed.title.sound": "Couldn't turn off your video's sound",
  "err.edit_failed.body": "Try again. If it keeps failing, choose the video again.",
  "err.edit_space":
    "Not enough space on your phone to prepare this video. Free up {size} and try again.",
  "fail.tryAgain": "Try again",

  // 5.10. The app was closed before the post finished
  "fail.killed.title": "Your {kind} wasn't posted",
  "fail.killed.title.photos": "Your {n} photos weren't posted",
  "fail.killed.body":
    "SokoSauti was closed before it finished. Choose the {kind} again and we'll keep your caption.",
  "fail.chooseAgain": "Choose {kind} again",
  // ...while it was being created: the server is asked whether it went live (Discard asks too)
  "fail.checking.title": "Checking whether your {kind} posted…",
  "fail.checking.title.photos": "Checking whether your {n} photos posted…",
  "fail.checking.body":
    "SokoSauti was closed while it was posting. We'll check as soon as you're back online.",

  // Another creator signed in on this phone before the post finished
  "fail.other.title": "This post is from another account",
  "fail.other.body":
    "It was started before a different account signed in on this phone, so it wasn't posted.",

  // create-v3 8.4. The background normaliser (VideoNormalizerWorker): /account's row in own mode,
  // /collaborations' card in community mode. The `.noPct` lines show while nothing is measured yet.
  "norm.own": "Getting your video ready to play smoothly · {n}%",
  "norm.own.noPct": "Getting your video ready to play smoothly",
  "norm.pause": "Pause",
  "norm.community.title": "Helping a video play smoothly",
  "norm.community.body": "Re-encoding another creator's video so it plays without stutter · {n}%",
  "norm.community.body.noPct": "Re-encoding another creator's video so it plays without stutter",
} as const;

export type UploadCopyKey = keyof typeof en;

/**
 * Swahili drafts, for the P1.5 translator pass to check before they are shown: the app shows English
 * only until then (`t` reads `en`): the lines the 1 Nov 2026 rename changed (reels-rename SPEC 10.2;
 * kind words are in src/lib/vocabulary.ts), and v3b's Trim and Sound lines (spec 8.2 marks them
 * [sw]).
 */
const sw: Partial<Record<UploadCopyKey, string>> = {
  "just.video": "Reel yako iko hewani kwenye Reels",
  "live.sub.video": "Reel yako iko kwenye Reels",
  "row.preparing.video": "Inaandaa video · {n}%",
  "err.edit_failed.title": "Imeshindikana kukata video yako",
  "err.edit_failed.title.sound": "Imeshindikana kuzima sauti ya video yako",
  "err.edit_failed.body": "Jaribu tena. Ikiendelea kushindikana, chagua video tena.",
  "err.edit_space":
    "Hakuna nafasi ya kutosha kwenye simu yako kuandaa video hii. Futa {size} kisha ujaribu tena.",
  "fail.tryAgain": "Jaribu tena",
};

export const uploadCopy: {
  en: Record<UploadCopyKey, string>;
  sw?: Partial<Record<UploadCopyKey, string>>;
} = { en, sw };

/** The English string for `key`, with its placeholders filled. */
export function t(key: UploadCopyKey, vars?: CopyVars): string {
  return fill(uploadCopy.en[key], vars);
}

/** A kind in the plural, for the rate nudge: "videos" (stored Reel), "reels" (stored Video), "photos". */
export function kindPlural(kind: PostKind): string {
  return kindNouns(kind);
}
