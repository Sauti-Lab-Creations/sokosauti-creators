// The Delete sheet (create-v3 3.3, 3.4), for the creator's own post on every surface; it replaces
// phase 1b's tile dialog. The post's thumbnail, "Delete this reel?", the words for its case (a
// booked post's are licence v2's, checked with SokoSauti as the sheet opens: the post and its label
// come down, what the brand can still do with a version it approved, and that a sent-back one needn't
// be deleted), what goes with it (likes and comments), and Delete above Keep, which has focus. Never
// refused for a booked post; the server re-derives everything and the snackbar says what happened.
import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, Heart, Loader2, MessageCircle } from "lucide-react";
import { BTN_DANGER, SEGMENT_ON } from "@/components/collab/ui";
import { useBackToClose } from "@/components/collab/useBackToClose";
import { STATE_LAYER } from "@/components/create/composerHooks";
import { ComposerModal } from "@/components/m3/Modal";
import { track } from "@/lib/analytics/track";
import { haptic } from "@/lib/android/haptics";
import { checkingLine, deleteSheetCopy, liveBooking, postNoun } from "@/lib/bookedPostCopy";
import { abortNormalizerFor } from "@/lib/normalizerCurrent";
import { deletePost, myPostBooking } from "@/lib/posts.functions";
import { deleteErrorCode, type DeleteErrorCode } from "@/lib/posts.shared";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { PostThumb } from "./PostOptionsSheet";
import type { PostTarget } from "./postOptions";
import { usePostActions, usePostManage } from "./usePostActions";

/** A delete with no answer after this is shown as failed (the creator can try again). */
export const DELETE_TIMEOUT_MS = 10_000;
/** The longest the sheet waits for a booked post's check before it says what it can't know. */
export const CHECK_CAP_MS = 3_000;

/** A line of words still to come: visible on the sheet's surface; it pulses on the normal tier only. */
const LINE = "mt-2 block h-3.5 rounded-md bg-foreground/10";

/** Keep has focus as the sheet opens: a neutral ring next to the red Delete (as DiscardSheet). */
const KEEP_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-2 focus-visible:ring-offset-popover";

type Failure = DeleteErrorCode | "offline";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function DeletePostSheet({
  open,
  target,
  lowTier,
  onClose,
}: {
  open: boolean;
  target: PostTarget;
  lowTier: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  const delFn = useServerFn(deletePost);
  const checkFn = useServerFn(myPostBooking);
  const actions = usePostActions();

  const [deleting, setDeleting] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [capped, setCapped] = useState(false);
  // Back while "Deleting…" takes the sheet's history entry, but the sheet waits for the answer: a
  // failure puts the entry back, so the next Back closes the sheet, not the page.
  const backed = useRef(false);
  const [entry, setEntry] = useState(0);
  useEffect(() => {
    if (!open) return;
    setDeleting(false);
    setFailure(null);
    setCapped(false);
    backed.current = false;
    const timer = setTimeout(() => setCapped(true), CHECK_CAP_MS);
    return () => clearTimeout(timer);
  }, [open, target.id]);

  // The booking: the grid's, else the server's (getPostManageInfo, shared with Post options).
  const { info, loading } = usePostManage(target, open);
  const booking = target.booking !== undefined ? target.booking : info?.booking;
  const live = liveBooking(booking);
  // Phase 1b: a live booking is checked with SokoSauti as the sheet opens (myPostBooking), since
  // this app's review status can be older than the brand's review.
  const check = useQuery({
    queryKey: ["my-post-booking", target.id],
    queryFn: () => checkFn({ data: { post_id: target.id } }),
    enabled: open && live,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const waitingForBooking = booking === undefined && target.paid?.kind === "booked" && loading;
  const checking = !capped && ((live && check.isPending) || waitingForBooking);
  const sheetInfo = { type: target.type, slideCount: target.slideCount, paid: target.paid };
  const copy = check.data
    ? deleteSheetCopy(
        { ...sheetInfo, booking: check.data.booking },
        target.handle,
        new Date(),
        check.data.fresh,
      )
    : deleteSheetCopy({ ...sheetInfo, booking }, target.handle, new Date(), !live);
  const checkingBrand =
    booking?.brand ?? (target.paid?.kind === "booked" ? target.paid.brand : null);

  const opened = useRef(false);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      return;
    }
    if (opened.current) return;
    opened.current = true;
    track("delete_open", { case: copy.case });
  }, [open, copy.case]);

  const likes = target.likes ?? info?.likes ?? 0;
  const comments = target.comments ?? info?.comments ?? 0;
  const noun = postNoun(target);
  const blocked = failure === "account_suspended" || failure === "not_authorized";

  const close = () => {
    if (!deleting) onClose();
  };
  useBackToClose(
    open,
    () => {
      if (deleting) backed.current = true;
      else onClose();
    },
    entry,
  );

  const run = async () => {
    if (deleting || checking || blocked) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setFailure("offline");
      track("delete_fail", { code: "offline" });
      haptic("error");
      return;
    }
    haptic("confirm");
    // The normaliser stops first, so no normalised copy is uploaded for a post that is gone.
    abortNormalizerFor(target.id);
    setFailure(null);
    setDeleting(true);
    const startedAt = Date.now();
    try {
      const outcome = await withTimeout(delFn({ data: { post_id: target.id } }), DELETE_TIMEOUT_MS);
      setDeleting(false);
      actions.afterDelete(target, outcome, copy, startedAt);
      onClose();
    } catch (e) {
      const code = deleteErrorCode(e);
      setDeleting(false);
      setFailure(code);
      if (backed.current) {
        backed.current = false;
        setEntry((n) => n + 1);
      }
      track("delete_fail", { code });
      haptic("error");
    }
  };

  const error =
    failure === "offline"
      ? t("delete.err.offline", { noun })
      : failure === "account_suspended"
        ? t("delete.err.suspended")
        : failure === "not_authorized"
          ? t("delete.err.notYours", { noun })
          : failure === "failed"
            ? t("delete.err.generic")
            : null;

  return (
    <ComposerModal
      open={open}
      lowTier={lowTier}
      enterMs={300}
      exitMs={200}
      role="alertdialog"
      layer="post"
      labelledBy={titleId}
      describedBy={bodyId}
      initialFocus={keepRef}
      onScrim={close}
      busy={checking}
      className="inset-x-0 bottom-0 mx-auto w-full max-w-[480px] rounded-t-[28px] bg-popover px-6 pb-[max(16px,env(safe-area-inset-bottom))] pt-2 shadow-[var(--highlight-top)]"
      closedClass="translate-y-full"
    >
      <div className="flex h-5 items-center justify-center" aria-hidden>
        <span className="h-1 w-8 rounded-full bg-[#3A342F]" />
      </div>
      <div className="mt-2 flex items-center gap-3">
        <PostThumb url={target.coverUrl} className="h-[60px] w-12 rounded-[10px]" />
        <h2 id={titleId} className="min-w-0 font-display text-[20px] font-bold leading-[26px]">
          {copy.title}
        </h2>
      </div>
      <div
        id={bodyId}
        aria-live="polite"
        className="mt-2 text-[15px] leading-[22px] text-muted-foreground"
      >
        {checking && checkingBrand ? (
          <>
            <p className="flex items-start gap-2">
              <Loader2
                aria-hidden
                className="mt-[3px] h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none"
              />
              <span>{checkingLine(checkingBrand)}</span>
            </p>
            <span
              aria-hidden
              className={cn(LINE, "w-full", !lowTier && "motion-safe:animate-pulse")}
            />
            <span
              aria-hidden
              className={cn(LINE, "w-2/3", !lowTier && "motion-safe:animate-pulse")}
            />
          </>
        ) : (
          <p>{copy.final ? `${copy.body} ${copy.final}` : copy.body}</p>
        )}
      </div>
      {(likes > 0 || comments > 0) && (
        <ul className="mt-3 space-y-1.5 text-[14px] leading-5 text-foreground/90">
          {likes > 0 && (
            <li className="flex items-center gap-2.5">
              <Heart aria-hidden className="h-5 w-5 text-muted-foreground" />
              {likes === 1 ? t("delete.likes.one") : t("delete.likes", { n: likes })}
            </li>
          )}
          {comments > 0 && (
            <li className="flex items-center gap-2.5">
              <MessageCircle aria-hidden className="h-5 w-5 text-muted-foreground" />
              {comments === 1 ? t("delete.comments.one") : t("delete.comments", { n: comments })}
            </li>
          )}
        </ul>
      )}
      {error && (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 text-[13px] leading-[18px] text-destructive"
        >
          <AlertCircle aria-hidden className="mt-px h-4 w-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}
      <div className="mt-6 flex flex-col gap-2">
        {!blocked && (
          <button
            type="button"
            onClick={() => void run()}
            disabled={checking}
            aria-disabled={deleting || undefined}
            className={cn(BTN_DANGER, "relative min-h-12", STATE_LAYER)}
          >
            {deleting ? (
              <>
                <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                {t("delete.deleting")}
              </>
            ) : failure === "failed" ? (
              t("delete.retry")
            ) : (
              t("delete.confirm")
            )}
          </button>
        )}
        <button
          ref={keepRef}
          type="button"
          onClick={close}
          aria-disabled={deleting || undefined}
          className={cn(
            "relative inline-flex min-h-12 w-full items-center justify-center rounded-2xl px-4 text-[15px] font-bold text-white transition active:scale-[0.98] motion-reduce:transition-none",
            SEGMENT_ON,
            KEEP_FOCUS,
            STATE_LAYER,
            deleting && "opacity-60",
          )}
        >
          {blocked ? t("delete.close") : t("delete.keep")}
        </button>
      </div>
    </ComposerModal>
  );
}
