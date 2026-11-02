import { Link } from "@tanstack/react-router";
import { Briefcase } from "lucide-react";
import { cn } from "@/lib/utils";
import { PaystackUpgradeCard } from "@/components/PaystackUpgradeCard";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";
import { APP_COLLABS_NOT_AVAILABLE } from "@/lib/appModeText";
import { BTN_GRADIENT, BTN_PRIMARY, SKELETON } from "./ui";

function Title() {
  return (
    <h1 className="font-display text-[28px] font-bold leading-[34px] tracking-tight">
      Your Collabs
    </h1>
  );
}

/** Tabs, two cards and the payouts row, in the shapes they will take. */
export function CollabsBodySkeleton() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="h-[60px] rounded-2xl bg-surface motion-safe:animate-pulse" />
      <div className="space-y-3">
        <div className="h-[232px] rounded-3xl bg-surface motion-safe:animate-pulse" />
        <div className="h-[232px] rounded-3xl bg-surface motion-safe:animate-pulse" />
      </div>
      <div className="h-[72px] rounded-3xl bg-surface motion-safe:animate-pulse" />
    </div>
  );
}

/** While the session or the profile loads: never the upsell, never empty values. */
export function CollabsSkeleton() {
  return (
    <div className="space-y-6 pb-6 pt-1">
      <div>
        <Title />
        <span aria-hidden className={cn(SKELETON, "mt-1.5 block h-3.5 w-40")} />
      </div>
      <CollabsBodySkeleton />
      <span role="status" className="sr-only">
        Loading your collabs
      </span>
    </div>
  );
}

export function CollabsSignedOut() {
  return (
    <div className="space-y-6 pb-6 pt-1">
      <Title />
      <section className="rounded-3xl bg-surface px-5 py-8 text-center shadow-card ring-1 ring-inset ring-border/60">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-primary">
          <Briefcase className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="mt-4 font-display text-[20px] font-bold leading-[26px]">
          Get paid for brand work
        </h2>
        <p className="mx-auto mt-2 max-w-[30ch] text-[15px] leading-[22px] text-muted-foreground">
          Sign in to see brand invites, deliver your content and get paid to M-Pesa or bank.
        </p>
        <Link to="/auth" className={cn(BTN_GRADIENT, "mt-5")}>
          Sign in or sign up
        </Link>
      </section>
    </div>
  );
}

const HOW = [
  "Brands find you in the SokoSauti Creator Directory and send a brief.",
  "You accept and deliver your content here.",
  "You're paid to M-Pesa or bank when the brand approves.",
];

/**
 * Collabs for a brand account, on Free and on Premium (src/lib/collab/whoseCollabs.ts): it is
 * never listed, so Premium doesn't bring it bookings.
 */
const BRAND_COLLABS =
  "Collabs are for creator accounts: brands find creators in the SokoSauti Creator Directory and book them there. Brand accounts aren't listed in the directory, so Premium doesn't bring a brand bookings.";

export function CollabsNotPremium({ isBrand = false }: { isBrand?: boolean }) {
  // Under Play Billing the app offers no Premium here; today it shows the web's card.
  const readOnly = useAppHidesPurchases();
  if (isBrand) {
    return (
      <div className="space-y-6 pb-6 pt-1">
        <Title />
        <p className="rounded-3xl bg-surface p-5 text-[15px] leading-[22px] text-muted-foreground ring-1 ring-inset ring-border/60">
          {BRAND_COLLABS}
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-6 pb-6 pt-1">
      <div>
        <Title />
        <p className="mt-1 text-[15px] leading-[22px] text-muted-foreground">
          Brands book you, you deliver, and you get paid to M-Pesa or bank.
        </p>
      </div>
      {readOnly ? (
        <p className="rounded-3xl bg-surface p-5 text-[15px] leading-[22px] text-muted-foreground ring-1 ring-inset ring-border/60">
          {APP_COLLABS_NOT_AVAILABLE}
        </p>
      ) : (
        <PaystackUpgradeCard />
      )}
      <section
        aria-labelledby="how-collabs"
        className="rounded-3xl bg-surface p-5 ring-1 ring-inset ring-border/60"
      >
        <h2 id="how-collabs" className="font-display text-[17px] font-bold leading-[22px]">
          How Collabs work
        </h2>
        <ol className="mt-4 space-y-3">
          {HOW.map((text, i) => (
            <li key={text} className="flex gap-3">
              <span
                aria-hidden
                className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/15 text-[12px] font-bold text-primary"
              >
                {i + 1}
              </span>
              <span className="text-[15px] leading-[22px] text-foreground/90">{text}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export function ProfileLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="space-y-6 pb-6 pt-1">
      <Title />
      <section className="rounded-3xl bg-surface px-5 py-7 text-center ring-1 ring-inset ring-border/60">
        <p className="font-display text-[17px] font-bold leading-[22px]">
          We couldn't load your account.
        </p>
        <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">
          Check your connection and try again.
        </p>
        <button type="button" onClick={onRetry} className={cn(BTN_PRIMARY, "mt-4")}>
          Try again
        </button>
      </section>
    </div>
  );
}
