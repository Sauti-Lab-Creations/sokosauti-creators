import { Link } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { WebOnly } from "@/components/app/WebOnly";
import { listingGaps, type ListingProfile } from "@/lib/billing/listing-readiness";
import { profileLinkFor } from "@/lib/collab/share";

/** Web Share, where the browser has it (not in every webview). */
type ShareNavigator = Navigator & { share?: (data: ShareData) => Promise<void> };

/** The fields of the profile this module reads. */
export interface VerifyProfile extends ListingProfile {
  verified?: boolean | null;
  is_premium?: boolean | null;
  handle?: string | null;
  /** A brand account (myProfile): never listed in the Creator Directory, so it has no booking link. */
  is_brand?: boolean | null;
}

/**
 * The creator's own profile line: share the booking link, or upgrade (on the web and in
 * the app today; not in the app under Play Billing, see WebOnly).
 *
 * The booking link opens the creator's Creator Directory profile on SokoSauti, so it is offered
 * only once that profile is live (`listing` is `myDirectoryListingStatus`'s status, the rule
 * Collabs uses, `profileLinkFor`); until then the creator shares their profile here and is told
 * what brings the booking link. `listing` undefined: still loading.
 */
export function VerifyAndPremium({
  profile,
  listing,
}: {
  profile: VerifyProfile | undefined;
  listing?: "listed" | "pending" | null;
}) {
  const verified = !!profile?.verified;
  const premium = !!profile?.is_premium;

  // A Premium brand: its booking link would open a Creator Directory profile it never has.
  if (premium && profile?.is_brand) return null;

  // Booking-link module: only for verified AND premium creators with a handle.
  if (verified && premium) {
    const rawHandle = String(profile?.handle ?? "")
      .replace(/^@/, "")
      .trim()
      .toLowerCase();
    if (!rawHandle) {
      console.warn("[VerifyAndPremium] Missing handle — hiding booking link module");
      return null;
    }
    // Same height as the buttons, so nothing moves when the listing status arrives.
    if (listing === undefined) {
      return <div aria-hidden className="h-12 rounded-xl bg-surface motion-safe:animate-pulse" />;
    }
    const link = profileLinkFor(profile, listing);
    if (!link) return null;
    const booking = link.kind === "booking";
    const what = booking ? "booking link" : "profile link";

    const copy = async () => {
      try {
        await navigator.clipboard.writeText(link.url);
        toast.success("Link copied");
      } catch {
        toast.error("Couldn't copy link");
      }
    };
    const share = async () => {
      const nav = typeof navigator !== "undefined" ? (navigator as ShareNavigator) : null;
      if (nav?.share) {
        try {
          await nav.share({
            title: booking ? "Book me on SokoSauti" : "Me on SokoSauti Creators",
            url: link.url,
          });
          return;
        } catch {
          /* user cancelled or share failed — fall through to copy */
        }
      }
      copy();
    };

    return (
      <div className="space-y-3">
        <div className="grid grid-cols-[1fr_auto] gap-3">
          <button
            type="button"
            onClick={share}
            className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground active:scale-[0.98]"
          >
            <KiteShareIcon className="h-4 w-4" /> Share {what}
          </button>
          <button
            type="button"
            onClick={copy}
            aria-label={`Copy ${what}`}
            className="grid h-12 w-12 place-items-center rounded-xl border border-border bg-surface text-foreground active:scale-[0.98]"
          >
            <Copy className="h-4 w-4" />
          </button>
        </div>
        {!booking &&
          (listingGaps(profile ?? {}).length > 0 ? (
            <p className="text-[13px] leading-[18px] text-muted-foreground">
              Your booking link comes once your Creator Directory profile is live.{" "}
              <Link to="/settings" hash="profile" className="font-semibold text-primary">
                Finish your profile
              </Link>
            </p>
          ) : (
            <p className="text-[13px] leading-[18px] text-muted-foreground">
              Your booking link comes once your Creator Directory profile is live.
            </p>
          ))}
      </div>
    );
  }

  // Upgrading is a purchase: the Android app under Play Billing shows no link to it.
  return (
    <WebOnly>
      <Link
        to="/billing"
        className="grid h-12 w-full place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground active:scale-[0.98]"
      >
        Upgrade to Premium
      </Link>
    </WebOnly>
  );
}
