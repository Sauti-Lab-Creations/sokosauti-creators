import type { ReactNode } from "react";
import { Circle } from "lucide-react";
import type { ListingGap } from "@/lib/billing/listing-readiness";

const COPY = {
  /** A new Premium: the payment buttons wait for these. */
  start: {
    title: "Complete your profile to go Premium",
    body: "Creator Premium lists you in the SokoSauti Creator Directory, and brands see these first. Add them in Settings, then come back here to pay.",
  },
  /** A renewal: payments go through, but the listing is held. */
  held: {
    title: "Your directory listing is on hold",
    body: "SokoSauti only lists complete profiles. Until you add these in Settings, your listing there isn't updated and it leaves the directory when its current period ends. Your Premium payments aren't affected.",
  },
} as const;

/**
 * The billing page's profile checklist (creators only: a brand account is never listed, so
 * myPremiumBilling gives it no gaps and this renders nothing): what the SokoSauti creator directory
 * listing still needs. `start` before a new Premium (the page holds its pay
 * buttons), `held` for a renewal whose listing is not being sent. Plain
 * props, so it renders without a router; the page passes the Settings link as
 * `action`.
 */
export function ListingReadinessCard({
  gaps,
  action,
  variant = "start",
}: {
  gaps: readonly ListingGap[];
  action?: ReactNode;
  variant?: keyof typeof COPY;
}) {
  if (gaps.length === 0) return null;
  const copy = COPY[variant];
  return (
    <section
      aria-label={copy.title}
      className="space-y-3 rounded-2xl border border-warning/40 bg-surface p-5"
    >
      <div>
        <h2 className="font-display text-lg font-bold">{copy.title}</h2>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{copy.body}</p>
      </div>
      <ul className="space-y-2">
        {gaps.map((gap) => (
          <li key={gap.key} className="flex items-start gap-2 text-sm text-foreground/85">
            <Circle
              className="mt-0.5 h-4 w-4 shrink-0 text-warning"
              strokeWidth={2.5}
              aria-hidden
            />
            {gap.label}
          </li>
        ))}
      </ul>
      {action}
    </section>
  );
}
