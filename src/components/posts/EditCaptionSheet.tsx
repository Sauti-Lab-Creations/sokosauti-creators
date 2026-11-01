// Edit caption (create-v3 3.7, CAPTION_EDIT): a full-height sheet over the page, from Post options.
// The app bar has Back, "Edit caption" and Save (aria-disabled until the words change); under it the
// post's thumbnail and kind, then the composer's own CaptionField (counter, link check) with the @
// and # buttons. An empty caption is allowed. Back with changes asks "Discard your changes?" first.
// Saving goes through updatePostCaption on the creator's own session; a paid partnership whose
// booking is open or paid is refused by the database and says why, and "Caption updated" follows a
// save. Nothing here sells anything.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import { FOCUS } from "@/components/collab/ui";
import { useBackToClose } from "@/components/collab/useBackToClose";
import { CaptionField } from "@/components/create/CaptionField";
import { STATE_LAYER } from "@/components/create/composerHooks";
import { insertAtCaret } from "@/components/create/composerLogic";
import { t as tc } from "@/components/create/copy";
import { DiscardSheet } from "@/components/create/DiscardSheet";
import { showSnack } from "@/components/create/snackStore";
import { ComposerModal } from "@/components/m3/Modal";
import { track } from "@/lib/analytics/track";
import { haptic } from "@/lib/android/haptics";
import { linkMatch } from "@/lib/create/postFields";
import { updatePostCaption } from "@/lib/posts.functions";
import { captionEditCode } from "@/lib/posts.shared";
import { cn } from "@/lib/utils";
import {
  CAPTION_SAVE_TIMEOUT_MS,
  captionChanged,
  captionErrorLine,
  lockedBrand,
  startingCaption,
} from "./captionEdit";
import { t } from "./copy";
import { PostThumb } from "./PostOptionsSheet";
import { optionsHeader, type PostTarget } from "./postOptions";
import { LEAVE_LOW_MS, LEAVE_MS, usePostActions, usePostManage } from "./usePostActions";

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** The 48 px app bar buttons' focus ring, inside the sheet. */
const BAR_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export function EditCaptionSheet({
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
  const errorId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const helperRef = useRef<HTMLDivElement>(null);
  const actions = usePostActions();
  const saveFn = useServerFn(updatePostCaption);

  // The stored caption: the target's own, or the server's for a public profile's tile.
  const { info } = usePostManage(target, open);
  const start = startingCaption(target, info?.caption);
  const [text, setText] = useState<string | null>(start);
  useEffect(() => {
    if (text === null && start !== null) setText(start);
  }, [text, start]);
  const changed = captionChanged(start, text);
  const match = text ? linkMatch(text) : null;
  const ready = text !== null;
  // The caret at the end of the caption once it is there, as a phone's own edit field opens.
  useEffect(() => {
    if (!open || !ready) return;
    const raf = requestAnimationFrame(() => {
      const el = fieldRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(raf);
  }, [open, ready]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discard, setDiscard] = useState(false);
  // Back while saving, or with changes, keeps the sheet: a new history entry, so the next Back
  // closes it and not the page.
  const [entry, setEntry] = useState(0);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(leave.current ?? undefined), []);

  const requestClose = (fromBack: boolean) => {
    if (saving) {
      if (fromBack) setEntry((n) => n + 1);
      return;
    }
    if (changed) {
      if (fromBack) setEntry((n) => n + 1);
      setDiscard(true);
      return;
    }
    onClose();
  };
  // The sheet's entry first, then the question's on top of it (effects run in this order).
  useBackToClose(open, () => requestClose(true), entry);
  useBackToClose(open && discard, () => setDiscard(false));

  // The caret after an @ or #, put back as the new text is drawn (before the next key can land).
  const caretAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = fieldRef.current;
    const at = caretAfter.current;
    if (!el || at === null) return;
    caretAfter.current = null;
    el.focus({ preventScroll: true });
    el.setSelectionRange(at, at);
  }, [text]);
  const insert = (char: "@" | "#") => {
    const el = fieldRef.current;
    if (!el || text === null) return;
    const next = insertAtCaret(text, el.selectionStart, el.selectionEnd, char);
    if (!next) return;
    caretAfter.current = next.caret;
    setText(next.text);
    setError(null);
  };

  const save = async () => {
    if (!changed || saving || text === null) return;
    if (match) {
      haptic("tick");
      fieldRef.current?.focus({ preventScroll: true });
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError(captionErrorLine("offline", ""));
      track("caption_edit_fail", { code: "offline" });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await withTimeout(
        saveFn({ data: { post_id: target.id, caption: text } }),
        CAPTION_SAVE_TIMEOUT_MS,
      );
      actions.afterCaptionEdit(target, res);
      setSaving(false);
      onClose();
    } catch (e) {
      const code = captionEditCode(e);
      setSaving(false);
      track("caption_edit_fail", { code });
      if (code === "gone") {
        showSnack(t("home.postGone"));
        onClose();
        return;
      }
      setError(captionErrorLine(code, lockedBrand(target, info?.booking)));
    }
  };

  const header = optionsHeader(target, null);
  return (
    <>
      <ComposerModal
        open={open}
        lowTier={lowTier}
        enterMs={300}
        exitMs={200}
        role="dialog"
        layer="post"
        labelledBy={titleId}
        initialFocus={fieldRef}
        busy={saving || !ready}
        onScrim={() => requestClose(false)}
        className="inset-x-0 bottom-0 top-[max(8px,env(safe-area-inset-top))] mx-auto flex w-full max-w-[480px] flex-col rounded-t-[28px] bg-popover pb-[max(16px,env(safe-area-inset-bottom))] shadow-[var(--highlight-top)]"
        closedClass="translate-y-full"
      >
        <div className="flex h-14 shrink-0 items-center gap-1 px-1">
          <button
            type="button"
            aria-label={t("caption.back.a11y")}
            onClick={() => requestClose(false)}
            className={cn(
              "relative grid h-12 w-12 place-items-center rounded-full",
              STATE_LAYER,
              BAR_FOCUS,
            )}
          >
            <ArrowLeft className="h-6 w-6" aria-hidden />
          </button>
          <h2
            id={titleId}
            className="min-w-0 flex-1 truncate font-display text-[18px] font-bold leading-6"
          >
            {t("caption.title")}
          </h2>
          <button
            type="button"
            aria-disabled={!changed || saving || undefined}
            aria-describedby={error ? errorId : undefined}
            onClick={() => void save()}
            className={cn(
              "relative inline-flex h-12 min-w-16 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-bold leading-5",
              changed && !saving ? "text-primary" : "text-foreground/40",
              STATE_LAYER,
              BAR_FOCUS,
            )}
          >
            {saving && (
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
            )}
            {saving ? t("caption.saving") : t("caption.save")}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          <div className="flex items-center gap-3 px-6 pb-4 pt-1">
            <PostThumb url={target.coverUrl} className="h-[50px] w-10 rounded-lg" />
            <p className="min-w-0 truncate text-[13px] leading-[18px] text-muted-foreground">
              {header.line1}
            </p>
          </div>
          {ready ? (
            <CaptionField
              value={text}
              onChange={(next) => {
                setText(next);
                setError(null);
              }}
              linkMatch={match}
              restored={false}
              onClearRestored={() => undefined}
              fieldRef={fieldRef}
              helperRef={helperRef}
              onFocus={() => undefined}
              onBlur={() => undefined}
            />
          ) : (
            <div aria-hidden className="mx-4 space-y-2 py-2">
              <span
                className={cn(
                  "block h-4 w-3/4 rounded-md bg-foreground/10",
                  !lowTier && "animate-pulse motion-reduce:animate-none",
                )}
              />
              <span
                className={cn(
                  "block h-4 w-1/2 rounded-md bg-foreground/10",
                  !lowTier && "animate-pulse motion-reduce:animate-none",
                )}
              />
            </div>
          )}
          {error && (
            <p
              id={errorId}
              role="alert"
              className="mx-4 mt-3 flex items-start gap-2 text-[13px] leading-[18px] text-destructive"
            >
              <AlertCircle className="mt-px h-4 w-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </p>
          )}
          <div className="mt-4 flex gap-2 px-4">
            {(["@", "#"] as const).map((char) => (
              <button
                key={char}
                type="button"
                disabled={!ready}
                aria-label={char === "@" ? tc("acc.at.a11y") : tc("acc.hash.a11y")}
                // Keep the caption focused (and the keyboard up) while tapping.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(char)}
                className={cn(
                  "relative grid h-12 w-12 place-items-center rounded-xl bg-surface-elevated font-display text-lg font-semibold",
                  FOCUS,
                  STATE_LAYER,
                )}
              >
                {char === "@" ? tc("acc.at") : tc("acc.hash")}
              </button>
            ))}
          </div>
        </div>
      </ComposerModal>
      <DiscardSheet
        open={discard}
        noun=""
        lowTier={lowTier}
        layer="postOver"
        words={{
          title: t("caption.discard.title"),
          body: t("caption.discard.body"),
          discard: t("caption.discard"),
          keep: t("caption.keep"),
        }}
        onKeep={() => setDiscard(false)}
        onDiscard={() => {
          setDiscard(false);
          // After the question has left and its history entry is off.
          clearTimeout(leave.current ?? undefined);
          leave.current = setTimeout(onClose, lowTier ? LEAVE_LOW_MS : LEAVE_MS);
        }}
      />
    </>
  );
}
