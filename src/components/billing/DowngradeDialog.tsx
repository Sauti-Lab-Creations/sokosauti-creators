import { useEffect } from "react";
import { X } from "lucide-react";
import type { AccountKind } from "@/lib/account-kind";
import type { Currency } from "@/lib/billing/pricing";
import { premiumLosses } from "./copy";
import { describeDowngrade, type DowngradeTarget, type PremiumRow } from "./premium-status";

/**
 * Confirms a scheduled move to Free (or yearly → monthly) and says, before
 * anything changes, when it applies and what switches off. A bottom sheet on
 * phones, a centred card on wider screens.
 */
export function DowngradeDialog({
  target,
  subscription,
  currency,
  busy,
  onOpenChange,
  onConfirm,
  now,
  accountKind = null,
}: {
  target: DowngradeTarget | null;
  subscription: PremiumRow | null;
  currency: Currency;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  /** ISO timestamp standing in for "now", so previews are stable. */
  now?: string;
  /** Creator or brand: what switches off is what Premium gave this kind (./copy.ts). */
  accountKind?: AccountKind | null;
}) {
  const open = !!target && !!subscription;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onOpenChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onOpenChange]);

  if (!target || !subscription) return null;
  const copy = describeDowngrade(target, subscription, currency, now ? new Date(now) : new Date());

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      onClick={() => !busy && onOpenChange(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="downgrade-title"
        // Never taller than the screen (a phone on its side is ~300px): it scrolls instead.
        className="max-h-[100dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl bg-background px-5 pt-5 sm:max-h-[calc(100dvh-2rem)] sm:rounded-3xl"
        style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="downgrade-title" className="font-display text-lg font-bold">
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={busy}
            aria-label="Close"
            className="rounded-full p-1 hover:bg-surface"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-foreground/85">{copy.body}</p>

        {copy.landsOnFree ? (
          <div className="mt-4 rounded-2xl bg-surface p-4">
            <p className="text-xs font-semibold text-muted-foreground">These switch off</p>
            <ul className="mt-2 space-y-1.5 text-sm">
              {premiumLosses(accountKind).map((f) => (
                <li key={f}>· {f}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="mt-4 rounded-2xl bg-surface p-4 text-sm">You keep everything in Premium.</p>
        )}
        {!copy.immediate && (
          <p className="mt-3 text-xs text-muted-foreground">You can undo this here until then.</p>
        )}

        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={busy}
            className="rounded-full bg-surface-elevated py-3 text-sm font-bold text-foreground disabled:opacity-60"
          >
            {target.plan === "free" ? "Keep Premium" : "Keep yearly"}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-full bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {busy ? "Scheduling…" : "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}
