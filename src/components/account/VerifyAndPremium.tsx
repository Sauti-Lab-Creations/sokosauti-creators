import { Link } from "@tanstack/react-router";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { WebOnly } from "@/components/app/WebOnly";

/** Web Share, where the browser has it (not in every webview). */
type ShareNavigator = Navigator & { share?: (data: ShareData) => Promise<void> };

/** The fields of the profile this module reads. */
export interface VerifyProfile {
  verified?: boolean | null;
  is_premium?: boolean | null;
  handle?: string | null;
  /** A brand account (myProfile): never listed in the Creator Directory, so it has no booking link. */
  is_brand?: boolean | null;
}

/**
 * The creator's own profile line: share the booking link, or upgrade (on the web and in
 * the app today; not in the app under Play Billing, see WebOnly).
 */
export function VerifyAndPremium({ profile }: { profile: VerifyProfile | undefined }) {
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
    const bookingUrl = `https://www.sokosauti.com/dashboard/digital-creators/@${rawHandle}`;

    const copy = async () => {
      try {
        await navigator.clipboard.writeText(bookingUrl);
        toast.success("Link copied");
      } catch {
        toast.error("Couldn't copy link");
      }
    };
    const share = async () => {
      const nav = typeof navigator !== "undefined" ? (navigator as ShareNavigator) : null;
      if (nav?.share) {
        try {
          await nav.share({ title: "Book me on SokoSauti", url: bookingUrl });
          return;
        } catch {
          /* user cancelled or share failed — fall through to copy */
        }
      }
      copy();
    };

    return (
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <button
          type="button"
          onClick={share}
          className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground active:scale-[0.98]"
        >
          <KiteShareIcon className="h-4 w-4" /> Share booking link
        </button>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy booking link"
          className="grid h-12 w-12 place-items-center rounded-xl border border-border bg-surface text-foreground active:scale-[0.98]"
        >
          <Copy className="h-4 w-4" />
        </button>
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
