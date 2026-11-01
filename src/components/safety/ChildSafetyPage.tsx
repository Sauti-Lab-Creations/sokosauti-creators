import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Flag, Mail, Phone, ShieldAlert } from "lucide-react";
import { ReportSheet } from "@/components/report/ReportSheet";
import { SAFETY_EMAIL, SAFETY_MAILTO } from "@/lib/reports";

// The public page linked from Google Play as the app's "Safety standards URL": SokoSauti
// Creators' published standards against child sexual abuse and exploitation (CSAE). It is part of
// the deployed site, so nobody can edit it in place. Every in-app path it names exists in the app
// (tests/safety/childSafety.test.tsx checks them).

const h2 = "font-display text-xl font-bold leading-tight tracking-tight sm:text-2xl";
const prose = "mt-3 text-[15px] leading-relaxed text-foreground/85";
const ul =
  "mt-4 list-disc space-y-2.5 pl-5 text-[15px] leading-relaxed text-foreground/85 marker:text-primary";
const label = "font-semibold text-foreground";
const link = "font-semibold text-primary underline underline-offset-2";
const card = "rounded-3xl bg-surface p-5 ring-1 ring-inset ring-border/60 sm:p-6";
const eyebrow = "text-[11px] font-bold uppercase tracking-[0.14em] text-primary";
const primaryBtn =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-6 text-sm font-bold text-primary-foreground transition active:scale-[0.98] sm:w-auto";
const secondaryBtn =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-surface-elevated px-6 text-sm font-bold text-foreground transition active:scale-[0.98] sm:w-auto";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={h2}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function ChildSafetyPage() {
  const [reportOpen, setReportOpen] = useState(false);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <article className="mx-auto w-full max-w-2xl px-5 pb-24 pt-10 sm:pt-16">
        <Link to="/" className="text-sm font-semibold text-primary hover:underline">
          ← Back to home
        </Link>

        <p className={`${eyebrow} mt-6`}>SokoSauti Creators</p>
        <h1 className="mt-2 font-display text-3xl font-bold leading-[1.1] tracking-tight sm:text-4xl">
          Child Safety Standards
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">Last updated: October 29, 2026</p>
        <p className="mt-5 text-[15.5px] leading-relaxed text-foreground/80">
          These are our standards against child sexual abuse and exploitation (CSAE). They apply to
          everyone who uses SokoSauti Creators: the SokoSauti for Creators app on Google Play and
          creators.sokosauti.com. SokoSauti is a product of Sauti Lab Creations Inc.
        </p>

        <section className="mt-7 rounded-3xl bg-destructive/[0.08] p-5 ring-1 ring-inset ring-destructive/35">
          <p className="flex items-center gap-2 font-display text-base font-bold">
            <ShieldAlert className="h-5 w-5 text-destructive" aria-hidden />
            Zero tolerance
          </p>
          <p className="mt-2 text-[15px] leading-relaxed text-foreground/85">
            We do not allow any content or behaviour that sexually exploits or endangers children.
            We remove it, close the accounts involved, and report it to the authorities.
          </p>
        </section>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <button type="button" onClick={() => setReportOpen(true)} className={primaryBtn}>
            <Flag className="h-4 w-4" aria-hidden />
            Report a concern
          </button>
          <a href={SAFETY_MAILTO} className={secondaryBtn}>
            <Mail className="h-4 w-4" aria-hidden />
            Email {SAFETY_EMAIL}
          </a>
        </div>

        <div className={`${card} mt-6`}>
          <p className="flex items-center gap-2 font-display text-base font-bold">
            <Phone className="h-4 w-4 text-primary" aria-hidden />
            If a child is in immediate danger
          </p>
          <p className="mt-2 text-[15px] leading-relaxed text-foreground/85">
            Call the police first: <span className={label}>999</span> or{" "}
            <span className={label}>112</span> in Kenya, or your local emergency number. In Kenya
            you can also call <span className={label}>Childline Kenya on 116</span>, free, any time.
          </p>
        </div>

        <div className="mt-14 space-y-14">
          <Section id="age" title="Who can use SokoSauti Creators">
            <p className={prose}>
              You must be 18 or older to create an account or use SokoSauti Creators. When we find
              an account that belongs to someone under 18, we close it.
            </p>
          </Section>

          <Section id="prohibited" title="What is not allowed">
            <p className={prose}>
              It is not allowed anywhere on SokoSauti Creators: in posts, videos, stories, captions,
              comments, profiles, chats or brand collaborations.
            </p>
            <ul className={ul}>
              <li>
                <span className={label}>Child sexual abuse material (CSAM):</span> any photo, video,
                drawing, animation, text or AI-generated material that shows or describes a child in
                a sexual way, and any request for it, offer of it or link to it.
              </li>
              <li>
                <span className={label}>Grooming:</span> building trust with a child, or with the
                people around them, to sexually abuse or exploit the child, online or offline.
              </li>
              <li>
                <span className={label}>Sexualising children:</span> sexual comments about children,
                or content that presents a child in a sexual or suggestive way.
              </li>
              <li>
                <span className={label}>Sextortion:</span> threatening to share intimate images of a
                child, or asking a child for them.
              </li>
              <li>
                <span className={label}>Trafficking and commercial sexual exploitation</span> of
                children, including advertising or arranging it.
              </li>
              <li>
                <span className={label}>Contacting a child</span> for sexual purposes, or trying to
                move a conversation with a child off SokoSauti.
              </li>
            </ul>
            <p className={prose}>
              Content that shows a child for a legitimate reason, such as a family brand campaign,
              must be non-sexual, and the creator must have the consent of the child's parent or
              guardian.
            </p>
          </Section>

          <Section id="prevention" title="How we prevent it">
            <ul className={ul}>
              <li>
                Accounts are for adults only, and our Terms prohibit sexual content of any kind.
              </li>
              <li>
                Captions and comments are filtered: sexual terms are removed and links are blocked,
                so people can't be led to other sites.
              </li>
              <li>
                Creators can send direct messages only to creators they follow, which limits contact
                from strangers.
              </li>
              <li>
                Every post, video, reel, comment, profile, chat and story has a Report option, and
                child safety reports go straight to our safety team.
              </li>
            </ul>
          </Section>

          <Section id="report" title="How to report">
            <p className={prose}>In the app or on creators.sokosauti.com:</p>
            <ul className={ul}>
              <li>
                On a post or in the home feed, tap the <span className={label}>⋯</span> or{" "}
                <span className={label}>flag</span> icon.
              </li>
              <li>
                On a reel, tap <span className={label}>Report</span> in its buttons: on the left of
                the screen, or under a wide reel.
              </li>
              <li>
                On a comment, tap <span className={label}>Report</span> under it.
              </li>
              <li>
                On a profile, a story or in a chat, tap the <span className={label}>flag</span> icon
                at the top.
              </li>
              <li>
                For anything else, go to <span className={label}>Account settings</span>, then{" "}
                <span className={label}>Report a safety concern</span>.
              </li>
            </ul>
            <p className={prose}>
              Choose <span className={label}>Child sexual abuse or exploitation</span> as the
              reason. We never tell the person you reported who reported them.
            </p>
            <p className={prose}>
              No account? Email{" "}
              <a href={SAFETY_MAILTO} className={link}>
                {SAFETY_EMAIL}
              </a>{" "}
              with the subject "Child safety report" and a link to the post, profile or username.
              Please don't send, save or share the material itself.
            </p>
          </Section>

          <Section id="response" title="What we do with a report">
            <ul className={ul}>
              <li>Child safety reports are reviewed first, within 24 hours.</li>
              <li>
                We remove the content and suspend the account as soon as we confirm a violation.
              </li>
              <li>
                We keep a secure copy of the reported content and account details, only for the
                investigation and the authorities, even if the account is deleted.
              </li>
              <li>
                We report child sexual abuse material and child exploitation to the authorities (see
                below), and we cooperate with law enforcement requests made through lawful process.
              </li>
            </ul>
          </Section>

          <Section id="authorities" title="Reporting to the authorities and the law">
            <p className={prose}>
              We comply with the child safety laws that apply to us, including Kenya's Children Act,
              2022, the Sexual Offences Act, 2006, and the Computer Misuse and Cybercrimes Act,
              2018, and the laws of the other countries where SokoSauti Creators is available.
            </p>
            <p className={prose}>
              In Kenya we report to the Directorate of Criminal Investigations (DCI) and the
              National Police Service. Outside Kenya we report to the national authority where the
              child or the offender appears to be, and to the NCMEC CyberTipline or the national
              hotline of the INHOPE network.
            </p>
          </Section>

          <Section id="contact" title="Child safety contact">
            <p className={prose}>
              Our safety team is SokoSauti's point of contact for child safety, including for law
              enforcement and child protection organisations. Email{" "}
              <a href={SAFETY_MAILTO} className={link}>
                {SAFETY_EMAIL}
              </a>{" "}
              with the subject "Child safety".
            </p>
            <p className={prose}>
              See also our{" "}
              <Link to="/terms" className={link}>
                Terms &amp; Conditions
              </Link>{" "}
              and{" "}
              <Link to="/privacy" className={link}>
                Privacy Policy
              </Link>
              .
            </p>
          </Section>
        </div>
      </article>

      {reportOpen && (
        <ReportSheet
          subjects={[{ type: "other", id: null }]}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}
