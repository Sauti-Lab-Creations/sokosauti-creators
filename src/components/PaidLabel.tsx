// What a post says about money, on every surface fans see it (AD-SPEC 2.1 and 2.2). The shield and
// "Paid partnership" mean SokoSauti checked the booking (a post_bookings row the server wrote);
// "Brand deal" is the creator's own word, muted and without a shield. No surface reads
// collab_brand directly: they all go through labelOf (src/lib/paidLabel.ts) and these parts.
//
// - FeedPaidHeader: the Home card's header, "@brand × @creator" with each name its own button,
//   then "Paid partnership".
// - VideoPaidLabel: the Videos slide's handle row and pill.
// - DetailPaidRow: the post detail's row, with its sub line.
// - TilePaidChip: the profile grid's chip.
// - AboutLabelSheet: what the label means, from any of them, with "Report this label".
import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRight, ShieldCheck } from "lucide-react";

import { BTN_SECONDARY, FOCUS } from "@/components/collab/ui";
import { CollabSheet } from "@/components/collab/CollabSheet";
import { ReportSheet } from "@/components/report/ReportSheet";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import {
  bookedMonth,
  brandMention,
  partnershipAria,
  partnershipLine,
  type PaidBrand,
  type PaidLabel,
} from "@/lib/paidLabel";
import { cn } from "@/lib/utils";

type Creator = { handle: string; verified?: boolean };

/** "@kilimofresh", a button to the brand's profile here when it has one; else plain text. */
function BrandName({ brand, className }: { brand: PaidBrand; className?: string }) {
  const navigate = useNavigate();
  const b = brandMention(brand);
  if (!b) return null;
  if (!b.handle) return <span className={className}>{b.text}</span>;
  return (
    <button
      type="button"
      onClick={() => navigate({ to: "/c/$handle", params: { handle: b.handle! } })}
      className={cn("rounded-sm", FOCUS, className)}
    >
      {b.text}
    </button>
  );
}

const Dot = () => (
  <span aria-hidden className="shrink-0 px-1">
    ·
  </span>
);

/** The opener of the About sheet: holds its open state and the report it can lead to. */
function useAbout() {
  const [open, setOpen] = useState(false);
  return { open, setOpen };
}

/**
 * The Home card's header text, right of the avatar (FeedPost). A booked post: line 1 "@brand ×
 * @creator" and the creator's badge, line 2 the shield and "Paid partnership". A Brand deal: the
 * creator's name, then "@creator · Brand deal · {brand}", muted. Otherwise the plain header.
 */
export function FeedPaidHeader({
  label,
  creator,
  displayName,
  postId,
  postName,
  location,
  onProfile,
}: {
  label: PaidLabel;
  creator: Creator;
  displayName: string;
  postId: string;
  postName: string;
  /** Shown after "@creator" on a post with no booking. */
  location?: string | null;
  onProfile: () => void;
}) {
  const about = useAbout();
  const sheet = (
    <AboutLabelSheet
      label={label}
      creatorHandle={creator.handle}
      postId={postId}
      postName={postName}
      open={about.open}
      onOpenChange={about.setOpen}
    />
  );
  if (label?.kind === "booked") {
    return (
      <div className="min-w-0 flex-1 text-left">
        <p className="flex min-w-0 items-center gap-1 text-sm font-semibold leading-tight">
          <span className="flex min-w-0 items-center gap-1 truncate">
            {/* The brand keeps its name whole up to 60% of the line; the creator's handle gives way. */}
            <BrandName brand={label.brand} className="max-w-[60%] shrink-0 truncate" />
            {brandMention(label.brand) && (
              <span aria-hidden className="shrink-0 text-muted-foreground">
                ×
              </span>
            )}
            <button
              type="button"
              onClick={onProfile}
              className={cn("min-w-0 truncate rounded-sm", FOCUS)}
            >
              @{creator.handle}
            </button>
          </span>
          {creator.verified && <VerifiedBadge className="h-3.5 w-3.5 shrink-0" />}
        </p>
        <button
          type="button"
          onClick={() => about.setOpen(true)}
          aria-label={partnershipAria(label.brand, creator.handle)}
          className={cn(
            "mt-0.5 inline-flex items-center gap-1 rounded-sm text-xs font-semibold leading-4 text-primary",
            FOCUS,
          )}
        >
          <ShieldCheck className="h-3 w-3" aria-hidden strokeWidth={2.4} />
          Paid partnership
        </button>
        {sheet}
      </div>
    );
  }
  return (
    <div className="min-w-0 flex-1 text-left">
      <button
        type="button"
        onClick={onProfile}
        className={cn("block w-full min-w-0 rounded-sm text-left", FOCUS)}
      >
        <p className="flex items-center gap-1 text-sm font-semibold leading-tight">
          <span className="truncate">{displayName}</span>
          {creator.verified && <VerifiedBadge className="h-3.5 w-3.5 shrink-0" />}
        </p>
      </button>
      {/* Flex, not inline text: a button is an atomic box, so one that overflows a truncated line
          hides whole (with the handle before it) instead of giving way character by character. */}
      <p className="flex min-w-0 items-center text-xs text-muted-foreground">
        <button
          type="button"
          onClick={onProfile}
          className={cn("max-w-[50%] shrink-0 truncate rounded-sm", FOCUS)}
        >
          @{creator.handle}
        </button>
        {location && (
          <>
            <Dot />
            <span className="min-w-0 truncate">{location}</span>
          </>
        )}
        {label?.kind === "deal" && (
          <>
            <Dot />
            <button
              type="button"
              onClick={() => about.setOpen(true)}
              aria-label={dealAria(label, creator.handle)}
              className={cn("min-w-0 truncate rounded-sm", FOCUS)}
            >
              Brand deal · {label.brand}
            </button>
          </>
        )}
      </p>
      {label && sheet}
    </div>
  );
}

/**
 * The Videos slide (over the video, white text): the handle row, "@brand × @creator" for a booked
 * post, and under the caption the pill, ShieldCheck "Paid partnership" or "Brand deal · {brand}".
 */
export function VideoPaidHandle({ label, creator }: { label: PaidLabel; creator: Creator }) {
  if (label?.kind !== "booked") {
    return (
      <>
        {creator.handle}
        {creator.verified && (
          <VerifiedBadge className="ml-1 inline-block h-3.5 w-3.5 align-[-2px]" />
        )}
      </>
    );
  }
  return (
    <>
      {partnershipLine(label.brand, creator.handle)}
      {creator.verified && <VerifiedBadge className="ml-1 inline-block h-3.5 w-3.5 align-[-2px]" />}
    </>
  );
}

export function VideoPaidLabel({
  label,
  creator,
  postId,
  postName,
  still = false,
}: {
  label: PaidLabel;
  creator: Creator;
  postId: string;
  postName: string;
  /** The composer's Videos view: the pill as it will show, without the About sheet. */
  still?: boolean;
}) {
  const about = useAbout();
  if (!label) return null;
  const booked = label.kind === "booked";
  const pill = cn(
    "mt-1 inline-flex min-h-6 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold backdrop-blur-md",
    booked ? "bg-primary/90 text-primary-foreground" : "bg-white/15 text-white",
  );
  const words = (
    <>
      {booked && <ShieldCheck className="h-3 w-3" aria-hidden strokeWidth={2.4} />}
      {booked ? "Paid partnership" : `Brand deal · ${label.brand}`}
    </>
  );
  if (still) return <span className={pill}>{words}</span>;
  return (
    <>
      <button
        type="button"
        onClick={() => about.setOpen(true)}
        aria-label={
          booked ? partnershipAria(label.brand, creator.handle) : dealAria(label, creator.handle)
        }
        className={cn(pill, FOCUS)}
      >
        {words}
      </button>
      <AboutLabelSheet
        label={label}
        creatorHandle={creator.handle}
        postId={postId}
        postName={postName}
        open={about.open}
        onOpenChange={about.setOpen}
      />
    </>
  );
}

/** The post detail's row: a booked post's partnership and when it was booked, or the Brand deal. */
export function DetailPaidRow({
  label,
  creatorHandle,
  postId,
  postName,
}: {
  label: PaidLabel;
  creatorHandle: string;
  postId: string;
  postName: string;
}) {
  const about = useAbout();
  if (!label) return null;
  const booked = label.kind === "booked";
  return (
    <>
      <button
        type="button"
        onClick={() => about.setOpen(true)}
        aria-label={
          booked ? partnershipAria(label.brand, creatorHandle) : dealAria(label, creatorHandle)
        }
        className={cn(
          "flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface px-3 py-2 text-left ring-1 ring-inset ring-border/60",
          FOCUS,
        )}
      >
        {booked ? (
          <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden strokeWidth={2.4} />
        ) : null}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block text-sm font-semibold",
              booked ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {booked ? "Paid partnership" : `Brand deal · ${label.brand}`}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {booked
              ? `${partnershipLine(label.brand, creatorHandle)} · Booked on SokoSauti · ${bookedMonth(label.since)}`
              : label.fromBooking
                ? "Not checked by SokoSauti"
                : `Added by @${creatorHandle}`}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <AboutLabelSheet
        label={label}
        creatorHandle={creatorHandle}
        postId={postId}
        postName={postName}
        open={about.open}
        onOpenChange={about.setOpen}
      />
    </>
  );
}

/** The profile grid's chip: ShieldCheck "PAID" for a booked post, a muted "BRAND DEAL" otherwise. */
export function TilePaidChip({ label }: { label: PaidLabel }) {
  if (!label) return null;
  if (label.kind === "booked") {
    return (
      <span className="absolute left-1 top-1 inline-flex items-center gap-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-bold uppercase text-primary-foreground">
        <ShieldCheck className="h-[9px] w-[9px]" aria-hidden strokeWidth={2.8} />
        Paid
        <span className="sr-only"> partnership</span>
      </span>
    );
  }
  return (
    <span className="absolute left-1 top-1 rounded-full bg-background/70 px-1.5 py-0.5 text-[9px] font-bold uppercase text-foreground backdrop-blur-md">
      Brand deal
    </span>
  );
}

/** The grid's filter (AD-SPEC 2.1): "All posts" · "Brand work · {n}", shown when n > 0. */
export function BrandWorkChips({
  count,
  value,
  onChange,
}: {
  count: number;
  value: "all" | "brand";
  onChange: (value: "all" | "brand") => void;
}) {
  if (count < 1) return null;
  const chip = (on: boolean) =>
    cn(
      "inline-flex min-h-9 items-center gap-1 rounded-full px-3.5 text-[13px] font-semibold",
      on
        ? "bg-foreground text-background"
        : "bg-surface text-muted-foreground ring-1 ring-inset ring-border/60",
      FOCUS,
    );
  return (
    <div role="group" aria-label="Show posts" className="flex gap-2 px-4 py-3">
      <button
        type="button"
        aria-pressed={value === "all"}
        onClick={() => onChange("all")}
        className={chip(value === "all")}
      >
        All posts
      </button>
      <button
        type="button"
        aria-pressed={value === "brand"}
        onClick={() => onChange("brand")}
        className={chip(value === "brand")}
      >
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
        Brand work · {count}
      </button>
    </div>
  );
}

/**
 * A Brand deal's accessible name: the creator's own claim, or (fromBooking) a brand that matches one
 * of their SokoSauti bookings, which they may never have typed.
 */
function dealAria(label: Extract<PaidLabel, { kind: "deal" }>, creatorHandle: string): string {
  return label.fromBooking
    ? `Brand deal with ${label.brand}. About this label`
    : `Brand deal with ${label.brand}, added by @${creatorHandle}. About this label`;
}

/** Who booked, in a sentence: "Kilimo Fresh Ltd (@kilimofresh)", or what SokoSauti gave of it. */
function brandSentenceName(brand: PaidBrand): string {
  if (brand.name && brand.username) return `${brand.name} (@${brand.username})`;
  if (brand.name) return brand.name;
  if (brand.username) return `@${brand.username}`;
  return "A brand";
}

/** "About this label" (AD-SPEC 2.1 and 2.2), with "Report this label" and "Done". */
export function AboutLabelSheet({
  label,
  creatorHandle,
  postId,
  postName,
  open,
  onOpenChange,
}: {
  label: PaidLabel;
  creatorHandle: string;
  postId: string;
  postName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [reporting, setReporting] = useState(false);
  if (!label) return null;
  const booked = label.kind === "booked";
  return (
    <>
      <CollabSheet
        open={open}
        onOpenChange={onOpenChange}
        title={booked ? "Paid partnership" : "Brand deal"}
        contentClassName="bg-popover"
        footer={
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                setReporting(true);
              }}
              className={BTN_SECONDARY}
            >
              Report this label
            </button>
            <button type="button" onClick={() => onOpenChange(false)} className={BTN_SECONDARY}>
              Done
            </button>
          </div>
        }
      >
        {booked ? (
          <>
            <p className="text-[15px] leading-[22px] text-foreground/90">
              {brandSentenceName(label.brand)} booked @{creatorHandle} for this post on SokoSauti
              and paid through SokoSauti. SokoSauti checked the booking. Creators can't add this
              label themselves.
            </p>
            <div className="mt-4 flex min-h-12 items-center gap-3 rounded-2xl bg-surface px-3 ring-1 ring-inset ring-border/60">
              <ShieldCheck
                className="h-4 w-4 shrink-0 text-primary"
                aria-hidden
                strokeWidth={2.4}
              />
              <span className="text-sm">
                Booked on SokoSauti ·{" "}
                <span className="font-semibold">{bookedMonth(label.since)}</span>
              </span>
            </div>
          </>
        ) : label.fromBooking ? (
          <p className="text-[15px] leading-[22px] text-foreground/90">
            This post names {label.brand} as a brand @{creatorHandle} worked with. SokoSauti hasn't
            checked this label.
          </p>
        ) : (
          <p className="text-[15px] leading-[22px] text-foreground/90">
            @{creatorHandle} says a brand paid them or sent them something for this post. SokoSauti
            didn't arrange this deal and hasn't checked it.
          </p>
        )}
      </CollabSheet>
      {reporting && (
        <ReportSheet
          subjects={[{ type: "post", id: postId, label: "This post", name: postName }]}
          onClose={() => setReporting(false)}
        />
      )}
    </>
  );
}
