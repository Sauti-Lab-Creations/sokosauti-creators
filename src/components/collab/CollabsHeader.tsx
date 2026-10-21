import { KiteShareIcon } from "@/components/KiteShareIcon";
import { cn } from "@/lib/utils";
import { FOCUS, PRESS, SKELETON } from "./ui";

/** "Your Collabs", an optional one-line summary, and the share-my-link pill. */
export function CollabsHeader({
  summary,
  shareKind,
  onShare,
}: {
  /** null shows a skeleton bar while the collabs load; "" hides the line. */
  summary: string | null;
  /** What the pill shares ("booking" or "profile" link); omit to hide it. */
  shareKind?: "booking" | "profile" | null;
  onShare?: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-[28px] font-bold leading-[34px] tracking-tight">
          Your Collabs
        </h1>
        {summary === null ? (
          <span aria-hidden className={cn(SKELETON, "mt-1.5 block h-3.5 w-40")} />
        ) : summary ? (
          <p className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">{summary}</p>
        ) : null}
      </div>
      {shareKind && onShare && (
        <button
          type="button"
          onClick={onShare}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-surface px-4 text-[14px] font-semibold text-foreground ring-1 ring-inset ring-border/60",
            PRESS,
            FOCUS,
          )}
        >
          <KiteShareIcon className="h-4 w-4 text-primary" aria-hidden />
          Share link
          <span className="sr-only">
            {shareKind === "booking" ? " to your booking page" : " to your profile"}
          </span>
        </button>
      )}
    </div>
  );
}
