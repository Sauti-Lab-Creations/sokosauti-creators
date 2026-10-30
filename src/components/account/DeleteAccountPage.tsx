import type { ReactNode } from "react";
import { ArrowRight, Check, Mail } from "lucide-react";
import { Link } from "@tanstack/react-router";

// The public page linked from the Google Play listing as the account deletion
// URL. It works without the app. Every path and label below is the creators
// app's own (Account tab, Account settings, the Account section's Danger zone).

const DELETE_EMAIL = "support@sokosauti.com";
const PRIVACY_EMAIL = "privacy@sokosauti.com";
const DELETE_SUBJECT = "Delete my SokoSauti Creators account";
const DELETE_BODY = [
  "Please delete my SokoSauti Creators account and its data.",
  "",
  "Account email:",
  "Username (if you have one):",
  "Display name:",
].join("\n");

export const DELETE_MAILTO = `mailto:${DELETE_EMAIL}?subject=${encodeURIComponent(
  DELETE_SUBJECT,
)}&body=${encodeURIComponent(DELETE_BODY)}`;

const h2 = "font-display text-xl font-bold leading-tight tracking-tight sm:text-2xl";
const h3 = "font-display text-base font-bold";
const prose = "text-[15px] leading-relaxed text-foreground/85";
const card = "rounded-3xl bg-surface p-5 ring-1 ring-inset ring-border/60 sm:p-6";
const eyebrow = "text-[11px] font-bold uppercase tracking-[0.14em] text-primary";
const label = "font-semibold text-foreground";
const link = "font-semibold text-primary underline underline-offset-2";
const primaryBtn =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-6 text-sm font-bold text-primary-foreground transition active:scale-[0.98] sm:w-auto";
const secondaryBtn =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-surface-elevated px-6 text-sm font-bold text-foreground transition active:scale-[0.98] sm:w-auto";
const ol =
  "mt-4 list-decimal space-y-3 pl-5 text-[15px] leading-relaxed text-foreground/85 marker:font-bold marker:text-primary";
const callout =
  "mt-6 border-l-2 border-primary py-1 pl-4 text-[14px] leading-relaxed text-muted-foreground";

type Row = { title: string; body: ReactNode; period?: string };

const quickSteps = [
  "Sign in",
  "Account settings",
  "Delete account",
  "Type DELETE",
  "Delete account",
];

const deleted: Row[] = [
  {
    title: "Profile",
    body: "Your display name, username, profile and cover photos, bio, location, languages, niche and social handles.",
  },
  {
    // pushToDirectory "deleted". SokoSauti cannot delete a listing that has bookings; it hides it
    // instead (is_verified false, premium_expires_at now), so influencers_public drops it at once.
    title: "Directory listing",
    body: "We ask SokoSauti to remove your listing from its creator directory. If it can't be removed, for example because you had a collaboration through SokoSauti, SokoSauti hides it from the directory instead, and it stays linked to SokoSauti's collaboration and payout records.",
  },
  {
    title: "Posts",
    body: "Your photos, reels and videos, with their captions, and the views, likes and comments on them.",
  },
  {
    // detach_account_from_chats, migration 0016.
    title: "Chats and messages",
    body: "The messages you sent, and your place in each chat, so your name no longer shows there. A chat with other people stays for them, with the messages they sent. A chat with nobody left in it is deleted.",
  },
  {
    title: "Comments, likes and saves",
    body: "Your comments, including the copies shown in other people's notifications, the likes you gave on posts and comments, and the posts you saved.",
  },
  {
    title: "Stories",
    body: "Your stories and who viewed them.",
  },
  {
    title: "Follows and subscriptions",
    body: "Who you follow and subscribe to, and who follows you.",
  },
  {
    title: "Notifications",
    body: "Your notifications. Notifications other people got about you stay, without your name or anything you wrote.",
  },
  {
    title: "Premium subscription",
    body: "Your Premium plan. Before we delete your account, we ask Paystack to stop any card renewal for it.",
  },
  {
    title: "Sign-in details",
    body: "Your email address, password, Google sign-in link and active sessions.",
  },
  {
    title: "Promo use",
    body: "Any promo code you redeemed on your account.",
  },
  {
    title: "Your copy of a SokoSauti brand",
    body: "Your copy of any SokoSauti brand account you were linked to.",
  },
];

const keptForAPeriod: Row[] = [
  {
    title: "Payment and payout records",
    period: "7 years",
    body: "Premium payments and the money paid out to you for collaborations, with amounts, dates and references. Financial regulations require us to keep them. After deletion our records of your Premium payments no longer carry your user ID. SokoSauti's records of your collaboration payments and payouts stay linked to your SokoSauti creator listing.",
  },
  {
    // queue_account_storage (migration 0016) removes every file under the account's folder,
    // including the files a brand's SokoSauti deliverable record points at. A brand's Ad Manager
    // copy (brand_ad_copies, migration 0023) is kept until its running ads end, 30 days at most
    // (owner decision O2), then purged.
    title: "Collaboration records",
    period: "7 years",
    body: "Each collaboration you took part in: the brief, dates, deliverables, price and any review. SokoSauti keeps them, linked to your SokoSauti creator listing. The photo and video files you delivered are deleted with your account, so the brand's copy of the collaboration no longer shows them. Copies of your delivered work that a brand saved in its SokoSauti Ad Manager are deleted too. Ads already running with them finish, for 30 days at most, and then stop.",
  },
  {
    // content_reports: reporter_id is set to NULL when the reporter's account goes; reports
    // about an account keep target_owner_id, the snapshot and the private copies in the
    // safety-evidence bucket (migration 0018); dismissing a report deletes its copies.
    title: "Safety reports",
    period: "As long as needed",
    body: "Reports you sent stay, without your name. Reports about your account or your content stay, with a private copy of the reported item and its files, for as long as we need them to keep people safe or the law requires. We keep reports about child sexual abuse or exploitation for the authorities. If we dismiss a report, we delete its copies of the item and its files.",
  },
  {
    title: "Opt-out records",
    period: "No set end date",
    body: "Your address on our do-not-email list, so we never email you again. If you unsubscribed from our emails, or they bounced, the record stays.",
  },
  {
    title: "Hosting backups",
    period: "Up to 30 days",
    body: "Our database host's automatic backups can still hold copies of your data, including the data listed above, until they expire: up to 30 days after you delete your account.",
  },
];

function RowList({ rows, icon }: { rows: Row[]; icon?: ReactNode }) {
  return (
    <ul className="mt-5 border-b border-border/60">
      {rows.map((row) => (
        <li
          key={row.title}
          className="grid gap-1.5 border-t border-border/60 py-4 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-6"
        >
          <div className="flex items-start gap-2.5">
            {icon}
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2 sm:flex-col sm:items-start">
              <span className="font-display text-[15px] font-semibold leading-snug">
                {row.title}
              </span>
              {row.period && (
                <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-[12px] font-semibold text-primary">
                  {row.period}
                </span>
              )}
            </div>
          </div>
          <p className="text-[14.5px] leading-relaxed text-muted-foreground">{row.body}</p>
        </li>
      ))}
    </ul>
  );
}

export default function DeleteAccountPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <article className="mx-auto w-full max-w-2xl px-5 pb-24 pt-10 sm:pt-16">
        <Link to="/" className="text-sm font-semibold text-primary hover:underline">
          ← Back to home
        </Link>

        <h1 className="mt-6 font-display text-3xl font-bold leading-[1.1] tracking-tight sm:text-4xl">
          Delete your SokoSauti Creators account
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">Last updated: October 29, 2026</p>
        <p className="mt-5 text-[15.5px] leading-relaxed text-foreground/80">
          This page explains how to delete your account in the SokoSauti Creators app on Google Play
          and at creators.sokosauti.com, and which data is deleted or kept. You can do it without
          the app, by email. SokoSauti is a product of Sauti Lab Creations Inc.
        </p>

        <section className="mt-7 rounded-3xl bg-primary/[0.07] p-5 ring-1 ring-inset ring-primary/35">
          <p className={eyebrow}>Steps at a glance</p>
          <ol className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 text-[15px] font-semibold">
            {quickSteps.map((step, i) => (
              <li key={`${step}-${i}`} className="flex items-center gap-x-2">
                {i > 0 && (
                  <ArrowRight
                    aria-hidden
                    className="h-3.5 w-3.5 text-muted-foreground rtl:-scale-x-100"
                  />
                )}
                {step}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-[14.5px] leading-relaxed text-foreground/80">
            Can't sign in? Email{" "}
            <a href={DELETE_MAILTO} className={link}>
              {DELETE_EMAIL}
            </a>
            .
          </p>
        </section>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Link to="/auth" search={{ mode: "signin" }} className={primaryBtn}>
            Sign in to delete your account
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
          <a href={DELETE_MAILTO} className={secondaryBtn}>
            <Mail className="h-4 w-4" aria-hidden />
            Email {DELETE_EMAIL}
          </a>
        </div>

        <div className="mt-14 space-y-14">
          <section aria-labelledby="how-to-delete">
            <h2 id="how-to-delete" className={h2}>
              How to delete your account
            </h2>

            <div className={`${card} mt-6`}>
              <p className={eyebrow}>Option A</p>
              <h3 className={`${h3} mt-2`}>In the app or on the web</h3>
              <ol className={ol}>
                <li>Sign in at creators.sokosauti.com or in the SokoSauti Creators app.</li>
                <li>
                  Tap the person icon, <span className={label}>Account</span>, at the bottom right
                  of the screen, then the gear icon at the top right,{" "}
                  <span className={label}>Account settings</span>.
                </li>
                <li>
                  Scroll down to the <span className={label}>Account</span> section, which lists
                  Sign out, the safety options, Disable account and a red{" "}
                  <span className={label}>Danger zone</span>. Tap{" "}
                  <span className={label}>Delete account</span> in the Danger zone.
                </li>
                <li>
                  Type <span className={label}>DELETE</span> in the box and tap{" "}
                  <span className={label}>Delete account</span>. Your account is deleted straight
                  away: you see "Account deleted" and are signed out.
                </li>
              </ol>

              <div className={callout}>
                <span className={label}>
                  If you see a message that your account can't be deleted
                </span>
                , we don't delete an account while money is held or owed to the creator: a
                collaboration whose payment is held or being released, or a payout that is
                processing, waiting for your payout account, needs an OTP or failed. The message
                says which. Finish or cancel the collaboration, or wait for the payout, then try
                again. If you can't, email{" "}
                <a href={DELETE_MAILTO} className={link}>
                  {DELETE_EMAIL}
                </a>
                .
              </div>

              <p className="mt-5 text-[14.5px] leading-relaxed text-muted-foreground">
                Want to hide your profile for now instead? Use{" "}
                <span className={label}>Disable account</span> in the same section. Sign back in to
                restore it.
              </p>
            </div>

            <div className={`${card} mt-4`}>
              <p className={eyebrow}>Option B</p>
              <h3 className={`${h3} mt-2`}>If you can't sign in</h3>
              <ol className={ol}>
                <li>
                  Try to get back in first: on the sign-in page tap{" "}
                  <span className={label}>Forgot password?</span> (enter the email address on your
                  account), or use <span className={label}>Continue with Google</span> if you signed
                  up that way.
                </li>
                <li>
                  Or email{" "}
                  <a href={DELETE_MAILTO} className={link}>
                    {DELETE_EMAIL}
                  </a>{" "}
                  from the email address on your account, with the subject{" "}
                  <span className={label}>"{DELETE_SUBJECT}"</span>. Include your username and your
                  display name.
                </li>
                <li>
                  Before we delete anything we confirm it is you. We check that the email comes from
                  the address on your account. If you no longer use that address, we may ask for
                  details only the account owner would know.
                </li>
                <li>
                  We reply by email, and then delete your account and the data described below.
                </li>
              </ol>
              <a href={DELETE_MAILTO} className={`${secondaryBtn} mt-6`}>
                <Mail className="h-4 w-4" aria-hidden />
                Email {DELETE_EMAIL}
              </a>
            </div>
          </section>

          <section aria-labelledby="what-we-delete">
            <h2 id="what-we-delete" className={h2}>
              What we delete
            </h2>
            <p className={`${prose} mt-4`}>
              When you tap <span className={label}>Delete account</span> and see "Account deleted",
              we delete the data below. It leaves our database straight away. Shortly after, the
              photo and video files are removed from storage, and we ask SokoSauti to remove your
              listing from its creator directory.
            </p>
            <RowList
              rows={deleted}
              icon={<Check aria-hidden className="mt-[3px] h-4 w-4 shrink-0 text-primary" />}
            />
          </section>

          <section aria-labelledby="what-we-keep">
            <h2 id="what-we-keep" className={h2}>
              What we keep, and for how long
            </h2>
            <h3 className={`${h3} mt-6`}>Kept for a period</h3>
            <RowList rows={keptForAPeriod} />

            <h3 className={`${h3} mt-10`}>Kept by others</h3>
            <ul className="mt-4 list-disc space-y-2.5 pl-5 text-[15px] leading-relaxed text-foreground/85">
              <li>
                Paystack keeps your billing details as a separate data controller, under its own
                privacy notice.
              </li>
              <li>
                A chat with other people stays for them, with the messages they sent. Your own
                messages are deleted.
              </li>
              <li>
                Messages you sent to a brand are also copied to that brand's SokoSauti inbox, and
                those copies stay there.
              </li>
              <li>
                Our email providers may keep copies of the emails we sent you, under their own
                terms.
              </li>
            </ul>
          </section>

          <section aria-labelledby="more-information">
            <h2 id="more-information" className={h2}>
              More information
            </h2>
            <p className={`${prose} mt-4`}>
              Our{" "}
              <Link to="/privacy" className={link}>
                Privacy Policy
              </Link>{" "}
              explains how we handle your data and your other rights, and our{" "}
              <Link to="/terms" className={link}>
                Terms &amp; Conditions
              </Link>{" "}
              cover your account.
            </p>
            <div className="mt-5 rounded-2xl bg-surface p-4 text-[14.5px] leading-relaxed ring-1 ring-inset ring-border/60">
              <p className="font-semibold text-foreground">
                SokoSauti Creators, a product of Sauti Lab Creations Inc.
              </p>
              <p className="text-muted-foreground">Account deletion: {DELETE_EMAIL}</p>
              <p className="text-muted-foreground">Privacy: {PRIVACY_EMAIL}</p>
              <p className="text-muted-foreground">Location: Nairobi, Kenya</p>
            </div>
          </section>
        </div>
      </article>
    </div>
  );
}
