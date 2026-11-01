import { createFileRoute, Link } from "@tanstack/react-router";
import { WebOnly } from "@/components/app/WebOnly";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms & Conditions · SokoSauti Creators Hub" },
      { name: "description", content: "Terms of service for SokoSauti Creators Hub — eligibility, content standards, intellectual property, collaborations, verification and account rules." },
      { property: "og:title", content: "Terms & Conditions · SokoSauti Creators Hub" },
      { property: "og:description", content: "Terms of service for SokoSauti Creators Hub — eligibility, content standards, intellectual property, collaborations, verification and account rules." },
      { property: "og:url", content: "https://creators.sokosauti.com/terms" },
      { property: "og:type", content: "website" },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/terms" },
    ],
  }),
  component: TermsPage,
});

function TermsPage() {
  return (
    <div className="mx-auto max-w-3xl px-6 py-16 text-foreground">
      <Link to="/" className="text-sm font-semibold text-primary hover:underline">
        ← Back to home
      </Link>
      <h1 className="mt-6 font-display text-3xl font-bold">Terms & Conditions</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: November 2026</p>

      <section className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">1. Acceptance of Terms</h2>
          <p className="mt-2">
            By creating an account or using SokoSauti Creators Hub (the "Platform"), you agree to be bound by these Terms & Conditions. If you do not agree, you may not use the Platform.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">2. Eligibility</h2>
          <p className="mt-2">
            You must be at least 18 years old to use the Platform. By signing up, you represent that you meet this requirement and that all information you provide is accurate and complete.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">3. Creator Accounts</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>You are responsible for maintaining the confidentiality of your account credentials.</li>
            <li>You may not impersonate another person or entity.</li>
            <li>You may not sell, transfer, or share your account without our prior written consent.</li>
          </ul>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">4. Content Standards</h2>
          <p className="mt-2">
            All content uploaded to the Platform must comply with our community guidelines. The following is strictly prohibited:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Any content that sexualises, exploits or endangers a child.</li>
            <li>Sexually explicit or pornographic material.</li>
            <li>Hate speech, harassment, or bullying.</li>
            <li>Violence, gore, or illegal activities.</li>
            <li>Copyright-infringing material.</li>
            <li>Misleading or fraudulent content.</li>
          </ul>
          <p className="mt-2">
            We reserve the right to remove any content that violates these standards and to suspend or terminate accounts of repeat offenders.
          </p>
          <p className="mt-2">
            We have zero tolerance for child sexual abuse and exploitation. Any content or behaviour
            that sexually exploits or endangers a child leads to removal, immediate suspension of
            the account and a report to the authorities. See our{" "}
            <Link to="/child-safety" className="font-semibold text-primary hover:underline">
              Child Safety Standards
            </Link>
            . You can report content, accounts and chats with the Report option in the app.
          </p>
        </div>

        {/* §5 and §6: the brand ad licence (LICENCE-V2.md C5). Version-neutral, since it ships
            while v1 is still the licence in force; each booking's own text is the one that applies.
            Owner-approved for go-live; the owner's lawyer reviews it after go-live (decision (c),
            30 Oct 2026). */}
        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">5. Intellectual Property</h2>
          <p className="mt-2">
            You retain ownership of the content you upload. By uploading content, you grant
            SokoSauti a non-exclusive, worldwide, royalty-free license to display, distribute, and
            promote your content on the Platform. This doesn't let SokoSauti or anyone else run your
            work as an ad; only a brand can, under the brand ad licence below.
          </p>
          <p className="mt-2">
            <span className="font-semibold text-foreground">Brand ad licence.</span> When you accept
            a booking from a brand on SokoSauti with “Accept and agree”, you agree to the brand ad
            licence shown in that booking (“Read the collaboration terms”); that text is what
            applies to the booking. Under the current licence, each post you deliver stays your own
            post with the “Paid partnership” label and only you decide whether it stays up; a
            version the brand sent back is never saved for it; once the brand approves a post, it
            may run the photos or video as its own ad on SokoSauti Creators for the period the
            licence states, with “Ad”, its own text and a “Visit advertiser” button, and SokoSauti
            never adds your username or caption to it. SokoSauti keeps the brand's copy, reviews
            every ad and enforces these limits. You keep ownership of your work.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">6. Collaborations and Subscriptions</h2>
          <p className="mt-2">
            The Platform facilitates brand collaborations and fan subscriptions. For collaborations
            booked through SokoSauti, SokoSauti runs the booking, the payment and the brand ad
            licence in §5: it adds the “Paid partnership” label, with the brand's name and your
            username, to the posts you make for those bookings, and the “Ad” label to a brand's ads.
            SokoSauti is not a party to deals made outside it; for those, use the Brand deal label.
            Creators are responsible for delivering agreed-upon content and complying with
            applicable advertising disclosure laws.
          </p>
          <p className="mt-2">
            Premium is a paid plan. Card subscriptions renew automatically at the end of each
            billing period until cancelled; mobile-money and bank payments are one-off and end with
            the period you paid for.{" "}
            <WebOnly>
              {/* Under Play Billing (APP_PURCHASES) the marker hides it in the app from the
                  first paint (styles.css); WebOnly removes it after hydration. */}
              <span data-web-only="">
                You can cancel or change your plan on the{" "}
                <Link to="/billing" className="font-semibold text-primary hover:underline">
                  Premium &amp; Billing
                </Link>{" "}
                page.{" "}
              </span>
            </WebOnly>
            Payments are processed by Paystack.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">7. Verification</h2>
          <p className="mt-2">
            Verified status is granted at our discretion. We may revoke verification if a creator violates these Terms or our community guidelines. The first 100 verified creators receive complimentary verification as part of our founding offer.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">8. Termination</h2>
          <p className="mt-2">
            We may suspend or terminate your account at any time for violations of these Terms. You may delete your account at any time from your account settings, or see{" "}
            <Link to="/delete-account" className="font-semibold text-primary hover:underline">
              how to delete it
            </Link>
            , including what we keep.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">9. Disclaimer of Warranties</h2>
          <p className="mt-2">
            The Platform is provided "as is" without warranties of any kind. We do not guarantee uninterrupted or error-free service.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">10. Governing Law</h2>
          <p className="mt-2">
            These Terms are governed by the laws of Kenya. Any disputes shall be resolved in the courts of Nairobi.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">11. Changes to Terms</h2>
          <p className="mt-2">
            We may update these Terms from time to time. We will notify you of material changes via email or through the Platform. Continued use after changes constitutes acceptance.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">12. Contact</h2>
          <p className="mt-2">
            For questions about these Terms, contact us at legal@sokosauti.com.
          </p>
        </div>
      </section>
    </div>
  );
}
