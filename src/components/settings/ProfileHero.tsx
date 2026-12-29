import { useRef } from "react";
import { CircleCheck, ArrowDown, Camera, Loader2 } from "lucide-react";
import { listingGaps, type ListingGap } from "@/lib/billing/listing-readiness";

/** The listing's required items, counted from the rule itself so the meter cannot drift from it. */
const LISTING_ITEMS = listingGaps({}).length;

/**
 * The meter's line once nothing is missing. Only a Premium creator is pushed to the Creator
 * Directory (a profile save pushes only while Premium), so only Premium says brands see it; a Free
 * creator is told it is ready and what lists it, and, under Play Billing (no purchase steering),
 * only that it is ready.
 */
function completeLine(premium: boolean, unsaved: boolean, readOnly: boolean): string {
  if (premium) {
    return unsaved
      ? "Brands will see your full profile once you save."
      : "Brands in the SokoSauti Creator Directory can see your full profile.";
  }
  const ready = unsaved
    ? "Save, and it's ready for the SokoSauti Creator Directory."
    : "Ready for the SokoSauti Creator Directory.";
  return readOnly ? ready : `${ready} Creator Premium lists it there.`;
}

/** A cover to fall back on until the creator adds one: a faint warm light over a dark well. */
const COVER_FALLBACK = {
  backgroundImage:
    "radial-gradient(120% 140% at 0% 0%, oklch(0.78 0.19 50 / 0.5), transparent 60%), radial-gradient(80% 100% at 100% 100%, oklch(0.62 0.21 32 / 0.25), transparent 70%), linear-gradient(160deg, oklch(0.26 0.02 60), oklch(0.16 0.008 60))",
};

export function ProfileHero({
  name,
  handle,
  avatarUrl,
  coverUrl,
  gaps,
  unsaved,
  uploadingAvatar,
  uploadingCover,
  onPickAvatar,
  onPickCover,
  onFocusGap,
  listing = true,
  premium = false,
  readOnly = false,
}: {
  name: string;
  handle: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  gaps: ListingGap[];
  /** Whether the profile form has changes that are not saved yet. */
  unsaved: boolean;
  uploadingAvatar: boolean;
  uploadingCover: boolean;
  onPickAvatar: (file: File) => void;
  onPickCover: (file: File) => void;
  onFocusGap: (gap: ListingGap) => void;
  /** The directory-profile meter; off for a brand account, which is never listed. */
  listing?: boolean;
  /** Whether the creator is Premium (`profiles.is_premium`): only then is the profile listed. */
  premium?: boolean;
  /** The app under Play Billing: no line steers to Premium. */
  readOnly?: boolean;
}) {
  const avatarInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);
  const ready = LISTING_ITEMS - gaps.length;
  const percent = Math.round((ready / LISTING_ITEMS) * 100);
  const initial = name.trim().slice(0, 1).toUpperCase() || "C";

  return (
    <section aria-label="Your profile" className="space-y-5">
      <div className="relative">
        <button
          type="button"
          onClick={() => coverInput.current?.click()}
          disabled={uploadingCover}
          aria-busy={uploadingCover}
          aria-label={coverUrl ? "Change cover image" : "Add cover image"}
          className="group relative block h-36 w-full overflow-hidden rounded-3xl bg-surface-elevated ring-1 ring-inset ring-border/60 disabled:cursor-wait"
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02] motion-reduce:transition-none"
            />
          ) : (
            <span aria-hidden className="absolute inset-0" style={COVER_FALLBACK} />
          )}
          <span
            aria-hidden
            className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent"
          />
          <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md">
            {uploadingCover ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Camera className="h-3.5 w-3.5" aria-hidden />
            )}
            {uploadingCover ? "Uploading…" : coverUrl ? "Change cover" : "Add cover"}
          </span>
        </button>
        <input
          ref={coverInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onPickCover(file);
          }}
        />
      </div>

      <div className="-mt-14 flex items-end gap-4 px-1">
        <div id="photo" className="scroll-mt-36">
          <button
            type="button"
            id="settings-avatar"
            onClick={() => avatarInput.current?.click()}
            disabled={uploadingAvatar}
            aria-busy={uploadingAvatar}
            aria-label={avatarUrl ? "Change profile photo" : "Add profile photo"}
            className="group relative block h-24 w-24 overflow-hidden rounded-[28px] bg-surface-elevated ring-4 ring-background shadow-card transition active:scale-[0.97] disabled:cursor-wait motion-reduce:active:scale-100"
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="grid h-full w-full place-items-center bg-gradient-primary font-display text-3xl font-bold text-primary-foreground">
                {initial}
              </span>
            )}
            <span className="absolute bottom-1.5 right-1.5 grid h-7 w-7 place-items-center rounded-full bg-background/90 text-foreground shadow ring-1 ring-border">
              {uploadingAvatar ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Camera className="h-3.5 w-3.5" aria-hidden />
              )}
            </span>
          </button>
          <input
            ref={avatarInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onPickAvatar(file);
            }}
          />
        </div>
        <div className="min-w-0 flex-1 pb-1">
          <p className="truncate font-display text-2xl font-bold tracking-tight">
            {name || "Creator"}
          </p>
          {handle && <p className="truncate text-sm text-muted-foreground">@{handle}</p>}
        </div>
      </div>

      {listing && (
        <div className="rounded-3xl bg-surface p-4 shadow-card ring-1 ring-inset ring-border/60">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-semibold">
              {gaps.length === 0 ? "Directory profile complete" : "Finish your directory profile"}
            </p>
            <p className="font-display text-sm font-bold tabular-nums text-muted-foreground">
              {ready} of {LISTING_ITEMS}
            </p>
          </div>
          <div
            role="progressbar"
            aria-label="Directory profile completeness"
            aria-valuemin={0}
            aria-valuemax={LISTING_ITEMS}
            aria-valuenow={ready}
            aria-valuetext={`${ready} of ${LISTING_ITEMS} items ready`}
            className="mt-3 h-2 overflow-hidden rounded-full bg-surface-elevated"
          >
            <div
              className="h-full rounded-full bg-gradient-primary transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
          {gaps.length === 0 ? (
            <p className="mt-3 flex items-center gap-2 text-[13px] text-muted-foreground">
              <CircleCheck className="h-4 w-4 shrink-0 text-success" aria-hidden />
              {completeLine(premium, unsaved, readOnly)}
            </p>
          ) : (
            <ul className="mt-3 flex flex-wrap gap-2">
              {gaps.map((gap) => (
                <li key={gap.key}>
                  <button
                    type="button"
                    onClick={() => onFocusGap(gap)}
                    aria-label={`${gap.label} (needed)`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-surface-elevated py-1 pl-3.5 pr-3 text-xs font-semibold text-foreground/85 ring-1 ring-inset ring-border transition hover:text-foreground"
                  >
                    {gap.label}
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
