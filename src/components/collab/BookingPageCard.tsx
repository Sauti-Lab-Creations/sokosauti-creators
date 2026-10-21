import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Copy, Globe, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { RadioGroup } from "@/components/ui/radio-group";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { AVAILABILITY_OPTIONS, type AvailabilityStatus } from "@/components/AvailabilityBadge";
import type { ListingGap } from "@/lib/billing/listing-readiness";
import type { ShareLink } from "@/lib/collab/share";
import {
  BTN_SECONDARY,
  DOT,
  FOCUS,
  ICON_TILE,
  LINK_QUIET,
  PRESS,
  SECTION,
  SEGMENT_ON,
  SKELETON,
} from "./ui";

export type DirectoryView =
  | { state: "loading" }
  | { state: "hidden" }
  | { state: "live" }
  | { state: "pending" }
  | { state: "gaps"; gaps: readonly ListingGap[] };

export type AvailabilityView = {
  state: "loading" | "error" | "ready";
  /** What is selected: the saving value while a change is in flight. */
  value: AvailabilityStatus | null;
  saving: boolean;
};

export type LinkView =
  | { state: "loading" }
  | { state: "ok"; link: ShareLink }
  | { state: "no_rates"; kind: ShareLink["kind"] }
  | { state: "no_handle" };

const SEGMENT_LABEL: Record<AvailabilityStatus, string> = {
  available: "Available",
  busy: "Limited",
  unavailable: "Unavailable",
};

const CAPTION: Record<AvailabilityStatus, string> = {
  available: "Brands see a green Available tag on your directory card.",
  busy: "Brands see “Limited availability” on your profile.",
  unavailable: "Brands see “Unavailable” on your profile.",
};

function DirectoryLine({ directory }: { directory: DirectoryView }) {
  if (directory.state === "hidden") return null;
  if (directory.state === "loading") {
    return <span aria-hidden className={cn(SKELETON, "mt-1.5 block h-3.5 w-48")} />;
  }
  const [dot, text, extra] =
    directory.state === "live"
      ? ["bg-success", "Live in the SokoSauti creator directory", null]
      : directory.state === "pending"
        ? ["bg-foreground/70", "Your listing is updating. Check back soon.", null]
        : [
            "bg-warning",
            `Listing on hold. Add: ${directory.gaps.map((g) => g.label).join(", ")}`,
            directory.gaps[0]?.anchor ?? "profile",
          ];
  return (
    <div className="mt-1">
      <p className="flex items-start gap-2 text-[13px] leading-[18px] text-muted-foreground">
        <span aria-hidden className={cn(DOT, dot, "mt-[5px]")} />
        <span className="min-w-0">{text}</span>
      </p>
      {extra && (
        <Link to="/settings" hash={extra} className={LINK_QUIET}>
          Fix in Settings
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
      )}
    </div>
  );
}

/** One control for one choice: how brands see your availability. */
export function AvailabilitySegment({
  availability,
  onChange,
  onRetry,
}: {
  availability: AvailabilityView;
  onChange: (value: AvailabilityStatus) => void;
  onRetry: () => void;
}) {
  if (availability.state === "loading") {
    return <span aria-hidden className={cn(SKELETON, "block h-14 rounded-2xl")} />;
  }
  const value = availability.state === "ready" ? availability.value : null;
  const option = AVAILABILITY_OPTIONS.find((o) => o.value === value) ?? null;
  return (
    <div>
      <RadioGroup
        aria-label="Availability"
        value={value ?? ""}
        onValueChange={(v) => {
          const next = v as AvailabilityStatus;
          if (next && next !== value) onChange(next);
        }}
        className="grid-cols-3 gap-1 rounded-2xl bg-surface-elevated p-1 ring-1 ring-inset ring-border/60"
      >
        {AVAILABILITY_OPTIONS.map((o) => {
          const selected = o.value === value;
          return (
            <RadioGroupPrimitive.Item
              key={o.value}
              value={o.value}
              className={cn(
                "inline-flex min-h-12 min-w-0 items-center justify-center rounded-xl px-1.5 text-[13px] font-semibold tracking-[-0.01em] transition-colors duration-200 min-[400px]:text-[14px] motion-reduce:transition-none",
                FOCUS,
                "focus-visible:ring-offset-0",
                selected ? SEGMENT_ON : "text-muted-foreground",
              )}
            >
              <span className="truncate">{SEGMENT_LABEL[o.value]}</span>
            </RadioGroupPrimitive.Item>
          );
        })}
      </RadioGroup>
      {availability.state === "error" ? (
        <div className="mt-1 flex min-h-11 items-center justify-between gap-2">
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Couldn't load your availability.
          </p>
          <button type="button" onClick={onRetry} className={cn(LINK_QUIET, "px-1")}>
            Try again
          </button>
        </div>
      ) : availability.saving ? (
        <p
          role="status"
          className="mt-2.5 flex items-center gap-2 text-[13px] leading-[18px] text-muted-foreground"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          Saving…
        </p>
      ) : option ? (
        <p className="mt-2.5 flex items-center gap-2 text-[13px] leading-[18px] text-muted-foreground">
          <span aria-hidden className={cn(DOT, option.dot)} />
          {CAPTION[option.value]}
        </p>
      ) : null}
    </div>
  );
}

/** How brands find and book you: directory status, availability, and your link. */
export function BookingPageCard({
  directory,
  availability,
  onAvailability,
  onRetryAvailability,
  link,
  onShare,
  onCopy,
}: {
  directory: DirectoryView;
  availability: AvailabilityView;
  onAvailability: (value: AvailabilityStatus) => void;
  onRetryAvailability: () => void;
  link: LinkView;
  onShare: () => void;
  onCopy: () => void;
}) {
  const kind =
    link.state === "ok" ? link.link.kind : link.state === "no_rates" ? link.kind : "booking";
  const unavailable =
    availability.state === "ready" && !availability.saving && availability.value === "unavailable";
  return (
    <section aria-labelledby="booking-page-title" className={SECTION}>
      <header className="flex items-start gap-3">
        <span className={ICON_TILE}>
          <Globe className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden />
        </span>
        <div className="min-w-0 pt-0.5">
          <h2 id="booking-page-title" className="font-display text-[17px] font-bold leading-tight">
            Your booking page
          </h2>
          <DirectoryLine directory={directory} />
        </div>
      </header>

      <div className="mt-5">
        <p className="mb-2 text-[13px] font-semibold text-muted-foreground">Availability</p>
        <AvailabilitySegment
          availability={availability}
          onChange={onAvailability}
          onRetry={onRetryAvailability}
        />
      </div>

      <div className="mt-5 border-t border-border/60 pt-4">
        {link.state === "ok" ? (
          <label
            htmlFor="booking-link"
            className="block text-[13px] font-semibold text-muted-foreground"
          >
            {kind === "booking" ? "Booking link" : "Profile link"}
          </label>
        ) : (
          <p className="text-[13px] font-semibold text-muted-foreground">
            {kind === "booking" ? "Booking link" : "Profile link"}
          </p>
        )}
        {link.state === "loading" ? (
          <span aria-hidden className={cn(SKELETON, "mt-2 block h-12 rounded-2xl")} />
        ) : link.state === "ok" ? (
          <>
            {/* The full link, so press-and-hold copies a link that works. */}
            <input
              id="booking-link"
              readOnly
              value={link.link.url}
              onFocus={(e) => e.currentTarget.select()}
              className="mt-2 block min-h-12 w-full truncate rounded-2xl bg-surface-elevated px-4 text-base text-foreground/90 ring-1 ring-inset ring-border/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {unavailable && (
              // The caption above already says brands see "Unavailable"; this is the fix.
              <button
                type="button"
                onClick={() => onAvailability("available")}
                className={cn(LINK_QUIET, "mt-1")}
              >
                Switch to Available first
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            )}
            <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
              <button type="button" onClick={onShare} className={BTN_SECONDARY}>
                <KiteShareIcon className="h-4 w-4 text-primary" />
                {kind === "booking" ? "Share booking link" : "Share profile link"}
              </button>
              <button
                type="button"
                onClick={onCopy}
                aria-label="Copy link"
                className={cn(
                  "grid h-12 w-12 place-items-center rounded-2xl bg-surface-elevated text-foreground ring-1 ring-inset ring-border/60",
                  PRESS,
                  FOCUS,
                )}
              >
                <Copy className="h-[18px] w-[18px]" aria-hidden />
              </button>
            </div>
          </>
        ) : link.state === "no_rates" ? (
          <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">
            Set your rates first, then share your link.
          </p>
        ) : (
          <div className="mt-1">
            <p className="text-[13px] leading-[18px] text-muted-foreground">
              Add a handle in Settings to get your link.
            </p>
            <Link to="/settings" hash="profile" className={LINK_QUIET}>
              Open Settings
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
