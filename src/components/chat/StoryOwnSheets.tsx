import { useEffect, useId, useRef } from "react";
import { Loader2, Lock } from "lucide-react";
import { shortChatTime } from "@/lib/chat/chatTime";
import type { StoryItem } from "@/lib/chat/types";
import { BottomSheet } from "./BottomSheet";
import { ChatAvatar } from "./ChatAvatar";
import { t } from "./copy";
import { useStoryViewers } from "./useStoryViewers";

/**
 * Seen by {n} (creators-social SPEC §8.4, Q3: the list): who viewed your story, newest first, and
 * the line that only you can see it. Your own view never counts (the server leaves it out).
 */
export function ViewersSheet({
  story,
  index,
  total,
  onClose,
}: {
  story: StoryItem;
  index: number;
  total: number;
  onClose: () => void;
}) {
  const q = useStoryViewers(story, true);
  const n = q.data?.count ?? story.viewer_count ?? 0;
  const titleId = useId();
  return (
    <BottomSheet label={t("own.seenBy", { n })} onClose={onClose} ownBack={false}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={titleId} className="font-display text-[19px] font-bold tracking-[-0.02em]">
          {t("own.seenBy", { n })}
        </h2>
        <span className="text-right text-[13px] text-quiet-foreground">
          {t("viewers.sub", { i: index + 1, n: total, ago: shortChatTime(story.created_at) })}
        </span>
      </div>
      <div
        tabIndex={0}
        aria-label={t("viewers.list")}
        aria-busy={q.isLoading || undefined}
        className="-mx-1 mt-1.5 max-h-[52dvh] overflow-y-auto rounded-xl px-1 outline-none focus-visible:ring-2 focus-visible:ring-foreground/60"
      >
        {q.isLoading ? (
          [0, 1, 2].map((i) => (
            <div key={i} aria-hidden className="flex min-h-[60px] items-center gap-3">
              <span className="chat-shimmer h-11 w-11 rounded-full" />
              <span className="chat-shimmer h-3.5 w-40 rounded-full" />
            </div>
          ))
        ) : q.isError ? (
          <div className="py-4">
            <p className="text-[14.5px] text-muted-foreground">{t("viewers.error")}</p>
            <button
              type="button"
              onClick={() => void q.refetch()}
              className="mt-2 inline-flex h-11 items-center rounded-full px-1 text-[15px] font-semibold text-primary"
            >
              {t("verror.retry")}
            </button>
          </div>
        ) : !q.data?.viewers.length ? (
          <p className="py-4 text-[14.5px] text-muted-foreground">{t("viewers.empty")}</p>
        ) : (
          <ul>
            {q.data.viewers.map(({ peer, seen_at }) => (
              <li key={peer.id} className="flex min-h-[60px] items-center gap-3">
                <ChatAvatar
                  size={44}
                  name={peer.display_name || peer.handle}
                  photo={peer.avatar_url}
                  brand={peer.is_brand}
                />
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[15px] font-semibold">
                    {peer.display_name || `@${peer.handle}`}
                  </b>
                  <span className="block truncate text-[13px] text-muted-foreground">
                    @{peer.handle}
                  </span>
                </span>
                <time
                  dateTime={seen_at}
                  className="text-[12.5px] tabular-nums text-quiet-foreground"
                >
                  {shortChatTime(seen_at)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="mt-1.5 flex items-center gap-2 border-t border-hairline-strong pt-2.5 text-[12.5px] text-quiet-foreground">
        <Lock aria-hidden className="h-[15px] w-[15px]" />
        {t("viewers.private")}
      </p>
    </BottomSheet>
  );
}

const FOCUSABLE = "button:not([disabled])";

/**
 * Delete this story? (SPEC §8.4): a centred alert dialog over the paused story. It says how many
 * views go with it; Delete story (red words on a red tint) and Keep it, which has focus first.
 * Busy: "Deleting…" and further presses ignored. A refusal or a failure is said in the dialog.
 */
export function DeleteDialog({
  views,
  busy,
  problem,
  onConfirm,
  onCancel,
}: {
  views: number;
  busy: boolean;
  problem: "refused" | "failed" | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const keepRef = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    keepRef.current?.focus();
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key !== "Tab") return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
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
    e.stopPropagation();
  };

  const body =
    views > 1
      ? t("delete.body", { n: views })
      : views === 1
        ? t("delete.bodyOne")
        : t("delete.bodyNone");

  return (
    <div data-control onKeyDown={onKeyDown}>
      <div aria-hidden onClick={onCancel} className="chat-scrim fixed inset-0 z-[80] bg-black/60" />
      <div
        ref={ref}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={`${id}-b`}
        className="chat-pop fixed left-1/2 top-1/2 z-[81] w-[calc(100%-48px)] max-w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-[24px] bg-surface px-5 pb-3.5 pt-6 text-foreground shadow-[0_0_0_1px_var(--hairline-strong),0_30px_80px_-20px_#000]"
      >
        <h2 id={`${id}-t`} className="mb-2 font-display text-[19px] font-bold tracking-[-0.02em]">
          {t("delete.title")}
        </h2>
        <p id={`${id}-b`} className="mb-5 text-[14.5px] leading-normal text-muted-foreground">
          {body}
        </p>
        {problem && (
          <p role="alert" className="-mt-2 mb-4 text-[14px] font-medium text-destructive-strong">
            {problem === "refused" ? t("delete.refused") : t("delete.failed")}
          </p>
        )}
        <button
          type="button"
          onClick={() => !busy && onConfirm()}
          aria-busy={busy || undefined}
          className="mb-1.5 flex h-[50px] w-full items-center justify-center gap-2 rounded-full bg-destructive-tint text-[15.5px] font-bold text-destructive-strong"
        >
          {busy && <Loader2 aria-hidden className="h-[18px] w-[18px] animate-spin" />}
          {busy ? t("delete.busy") : t("delete.yes")}
        </button>
        <button
          ref={keepRef}
          type="button"
          onClick={onCancel}
          className="flex h-[50px] w-full items-center justify-center rounded-full text-[15.5px] font-semibold"
        >
          {t("delete.no")}
        </button>
      </div>
    </div>
  );
}
