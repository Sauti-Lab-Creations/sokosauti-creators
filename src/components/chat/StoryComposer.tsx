import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Users, X } from "lucide-react";
import { moderateText, sanitizeText } from "@/lib/moderation";
import type { StoryItem } from "@/lib/chat/types";
import { PHOTO_MATTE } from "@/lib/media/frames";
import { t } from "./copy";
import { inertOthers } from "./layer";
import { useBackLayer } from "./useBackLayer";
import { SoundBars } from "./SoundBars";

const CAPTION_MAX = 300;
const COUNT_FROM = 260;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex]:not([tabindex="-1"])';

/**
 * "Add to your story" (creators-social SPEC §7): the pick shown whole at its own shape on black,
 * the queue line that says where it goes ("Adds to your story · 24 hours", after your live
 * stories), an optional caption (300 at most; `createStory` sanitises and moderates it again), who
 * sees it, and one orange Share to your story, which hands the pick back and returns to Chat at
 * once (the upload goes on in your tray slot). Nothing posts on pick any more. A photo the browser
 * can't draw (HEIC) gets a plain tile and still shares, as today.
 */
export function StoryComposer({
  previewUrl,
  mediaType,
  ext,
  live,
  onShare,
  onDiscard,
}: {
  previewUrl: string;
  mediaType: "image" | "video";
  ext: string;
  /** Your live stories, oldest first: the new one plays after them. */
  live: StoryItem[];
  onShare: (caption: string) => void;
  onDiscard: () => void;
}) {
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [broken, setBroken] = useState(ext === "heic");
  const [muted, setMuted] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const titleId = useId();
  const errorId = useId();

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // The Chat page under it is out of reach while it is open (a screen reader's swipe, Tab).
    const release = inertOthers(rootRef.current);
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      release();
      if (back?.isConnected) back.focus();
    };
  }, []);

  const leave = () => (caption.trim() ? setAsking(true) : onDiscard());

  // Android Back does what × does (asks first when a caption is typed), and closes that question
  // like Keep editing; the screen stays, so it takes a new history entry for the next Back.
  const [backEntry, setBackEntry] = useState(0);
  useBackLayer(
    true,
    () => {
      if (asking) setAsking(false);
      else if (caption.trim()) setAsking(true);
      else return onDiscard();
      setBackEntry((n) => n + 1);
    },
    backEntry,
  );

  const share = () => {
    const text = caption.trim();
    const verdict = moderateText(sanitizeText(text));
    if (!verdict.ok) {
      setError(verdict.reason);
      inputRef.current?.focus();
      return;
    }
    onShare(text);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (asking) setAsking(false);
      else leave();
      return;
    }
    if (e.key !== "Tab") return;
    const scope = asking ? rootRef.current?.querySelector("[role=alertdialog]") : rootRef.current;
    const items = Array.from(scope?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const queue = live.slice(-4);
  const left = CAPTION_MAX - caption.length;

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[72] flex justify-center"
      style={{ background: PHOTO_MATTE }}
    >
      <div className="flex h-full w-full max-w-[480px] flex-col text-white">
        <div className="flex h-[60px] shrink-0 items-center justify-between px-2 pt-[env(safe-area-inset-top)]">
          <button
            ref={closeRef}
            type="button"
            onClick={leave}
            aria-label={t("add.discard")}
            className="grid h-11 w-11 place-items-center rounded-full"
          >
            <X className="h-6 w-6" />
          </button>
          <h2 id={titleId} className="font-display text-base font-bold tracking-[-0.01em]">
            {t("add.title")}
          </h2>
          <span aria-hidden className="w-11" />
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center">
          {broken ? (
            <div className="grid aspect-[3/4] max-h-full w-[min(100%,300px)] place-items-center bg-surface px-8 text-center text-[14.5px] leading-[1.5] text-muted-foreground">
              {t("add.heic")}
            </div>
          ) : mediaType === "video" ? (
            <>
              <video
                ref={videoRef}
                src={previewUrl}
                muted={muted}
                loop
                autoPlay
                playsInline
                className="max-h-full max-w-full object-contain"
              />
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-pressed={!muted}
                aria-label={muted ? t("add.soundOff") : t("add.soundOn")}
                className="absolute bottom-3 right-3 grid h-11 w-11 place-items-center rounded-full"
              >
                {/* The viewer's sound button: a 38 px glass circle, so it shows on black too. */}
                <span className="story-glass grid h-[38px] w-[38px] place-items-center rounded-full">
                  <SoundBars muted={muted} speaking={!muted} />
                </span>
              </button>
            </>
          ) : (
            <img
              src={previewUrl}
              alt=""
              onError={() => setBroken(true)}
              className="max-h-full max-w-full object-contain"
            />
          )}
        </div>

        <div className="shrink-0 bg-black px-5 pb-[calc(16px+env(safe-area-inset-bottom))] pt-3.5">
          <div className="flex items-center gap-3 text-[13.5px] leading-[1.35] text-white/80">
            <span aria-hidden className="flex shrink-0 gap-1">
              {queue.map((s) => (
                <span
                  key={s.id}
                  className="h-10 w-[26px] overflow-hidden rounded-[6px] opacity-[0.72]"
                >
                  <QueueThumb url={s.media_url} video={s.media_type === "video"} />
                </span>
              ))}
              <span className="h-10 w-[26px] overflow-hidden rounded-[6px] shadow-[0_0_0_2px_var(--primary)]">
                {broken ? (
                  <span className="block h-full w-full bg-surface" />
                ) : (
                  <QueueThumb url={previewUrl} video={mediaType === "video"} />
                )}
              </span>
            </span>
            <span>
              <b className="block font-semibold text-white">{t("add.queue")}</b>
              {live.length === 0
                ? t("add.first")
                : live.length === 1
                  ? t("add.afterOne")
                  : t("add.after", { n: live.length })}
            </span>
          </div>

          <label htmlFor={`${titleId}-caption`} className="sr-only">
            {t("add.captionLabel")}
          </label>
          <input
            ref={inputRef}
            id={`${titleId}-caption`}
            value={caption}
            maxLength={CAPTION_MAX}
            onChange={(e) => {
              setCaption(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                share();
              }
            }}
            placeholder={t("add.caption")}
            enterKeyHint="send"
            autoComplete="off"
            aria-invalid={!!error || undefined}
            aria-describedby={error ? errorId : undefined}
            className={`mb-1 mt-3.5 h-[50px] w-full rounded-2xl bg-white/[0.08] px-4 text-base text-white placeholder:text-white/60 focus:outline-none ${
              error
                ? "shadow-[inset_0_0_0_2px_var(--destructive-strong)]"
                : "shadow-[inset_0_0_0_1px_rgb(255_255_255/0.22)] focus:shadow-[inset_0_0_0_2px_rgb(255_255_255/0.9)]"
            }`}
          />
          <div className="flex min-h-[18px] items-start justify-between gap-3 text-[13px]">
            <span id={errorId} role="alert" className="text-destructive-strong">
              {error}
            </span>
            {caption.length >= COUNT_FROM && (
              <span className="shrink-0 tabular-nums text-white/70">
                {t("add.left", { n: left })}
              </span>
            )}
          </div>
          <p className="mx-0.5 mb-3.5 mt-1 flex items-start gap-2 text-[13px] leading-[1.45] text-white/70">
            <Users aria-hidden className="mt-px h-4 w-4 shrink-0" />
            {t("add.who")}
          </p>
          <button
            type="button"
            onClick={share}
            className="flex h-14 w-full items-center justify-center rounded-full bg-primary-cta text-[17px] font-bold text-white shadow-[0_10px_30px_-12px_rgb(219_51_0/0.7)] transition-transform duration-100 active:scale-[0.985] active:bg-primary-cta-press motion-reduce:transition-none"
          >
            {t("add.cta")}
          </button>
        </div>
      </div>

      {asking && (
        <>
          <div aria-hidden className="chat-scrim fixed inset-0 z-[80] bg-black/60" />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`${titleId}-q`}
            className="chat-pop fixed left-1/2 top-1/2 z-[81] w-[calc(100%-48px)] max-w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-[24px] bg-surface px-5 pb-3.5 pt-6 text-foreground shadow-[0_0_0_1px_var(--hairline-strong),0_30px_80px_-20px_#000]"
          >
            <h2
              id={`${titleId}-q`}
              className="mb-5 font-display text-[19px] font-bold tracking-[-0.02em]"
            >
              {t("add.discardQ")}
            </h2>
            <button
              type="button"
              autoFocus
              onClick={onDiscard}
              className="mb-1.5 flex h-[50px] w-full items-center justify-center rounded-full bg-destructive-tint text-[15.5px] font-bold text-destructive-strong"
            >
              {t("add.discard")}
            </button>
            <button
              type="button"
              onClick={() => setAsking(false)}
              className="flex h-[50px] w-full items-center justify-center rounded-full text-[15.5px] font-semibold"
            >
              {t("add.keep")}
            </button>
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}

/** A 26 × 40 queue thumbnail: an identifying cover beside the queue line's words. */
function QueueThumb({ url, video }: { url: string; video: boolean }) {
  return video ? (
    <video
      src={`${url}#t=0.1`}
      muted
      playsInline
      preload="metadata"
      className="h-full w-full object-cover"
    />
  ) : (
    <img src={url} alt="" className="h-full w-full object-cover" />
  );
}
