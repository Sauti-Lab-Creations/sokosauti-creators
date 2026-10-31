import { useEffect, useId, useState } from "react";
import {
  ChevronDown,
  Clapperboard,
  Handshake,
  Loader2,
  Megaphone,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AcceptSheetView } from "@/lib/collab/acceptTerms";
import type { CardView } from "@/lib/collab/view";
import { BrandLogo } from "./CollabCard";
import { CollabSheet } from "./CollabSheet";
import { BTN_PRIMARY, BTN_SECONDARY, EYEBROW, ICON_TILE, LINK_QUIET } from "./ui";

const ICONS: Record<AcceptSheetView["bullets"][number]["key"], LucideIcon> = {
  make: Clapperboard,
  label: ShieldCheck,
  changes: RefreshCw,
  ads: Megaphone,
  free: Handshake,
};

/**
 * "Accept @brand's booking?" (AD-SPEC 2.4): the bullets of the booking's licence version
 * (ACCEPT_BULLETS; v2: what the creator makes and for how much, that each post is theirs with the
 * paid partnership label, that a version sent back is never saved for the brand, the brand ad
 * licence in plain words, and that they keep their work and stay free to work with anyone). "Read
 * the collaboration terms" opens the licence exactly as SokoSauti records it, paragraphs kept.
 */
export function AcceptSheet({
  open,
  onOpenChange,
  view,
  logo,
  pending,
  onAccept,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: AcceptSheetView | null;
  logo: Pick<CardView, "logoUrl" | "initials"> | null;
  pending: boolean;
  onAccept: () => void;
}) {
  const [terms, setTerms] = useState(false);
  const termsId = useId();
  useEffect(() => {
    if (!open) setTerms(false);
  }, [open]);

  return (
    <CollabSheet
      open={open && !!view}
      onOpenChange={(o) => {
        if (!pending) onOpenChange(o);
      }}
      title={view?.title ?? ""}
      leading={logo ? <BrandLogo view={logo} /> : undefined}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={BTN_SECONDARY}
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Not now
          </button>
          <button
            type="button"
            className={cn(BTN_PRIMARY, "px-3 whitespace-nowrap")}
            disabled={pending}
            onClick={onAccept}
          >
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
                <span className="sr-only">Saving…</span>
                <span aria-hidden>Accept and agree</span>
              </>
            ) : (
              "Accept and agree"
            )}
          </button>
        </div>
      }
    >
      {view && (
        <div className="pt-1">
          <ul className="space-y-3.5">
            {view.bullets.map((b) => {
              const Icon = ICONS[b.key];
              return (
                <li key={b.key} className="flex gap-3">
                  <span aria-hidden className={cn(ICON_TILE, "h-9 w-9 rounded-xl")}>
                    <Icon
                      className={cn("h-[18px] w-[18px]", b.key === "label" && "text-primary")}
                    />
                  </span>
                  <span className="min-w-0 pt-1.5 text-[15px] leading-[22px] text-foreground/90">
                    {b.text}
                  </span>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className={cn(LINK_QUIET, "mt-3")}
            aria-expanded={terms}
            aria-controls={termsId}
            onClick={() => setTerms((t) => !t)}
          >
            Read the collaboration terms
            <ChevronDown
              className={cn(
                "h-4 w-4 transition-transform motion-reduce:transition-none",
                terms && "rotate-180",
              )}
              aria-hidden
            />
          </button>
          <section
            id={termsId}
            hidden={!terms}
            className="mt-1 rounded-2xl bg-surface-elevated p-4 ring-1 ring-inset ring-border/60"
          >
            <h3 className={EYEBROW}>Brand ad licence · {view.licence.version}</h3>
            <p className="mt-2 whitespace-pre-line text-[13px] leading-5 text-foreground/85">
              {view.licence.text}
            </p>
          </section>
        </div>
      )}
    </CollabSheet>
  );
}
