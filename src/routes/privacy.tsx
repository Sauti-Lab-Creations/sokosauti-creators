import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy · SokoSauti Creators Hub" },
      { name: "description", content: "How SokoSauti Creators Hub collects, uses, stores and protects creator data, content, usage metrics and account information." },
      { property: "og:title", content: "Privacy Policy · SokoSauti Creators Hub" },
      { property: "og:description", content: "How SokoSauti Creators Hub collects, uses, stores and protects creator data, content, usage metrics and account information." },
      { property: "og:url", content: "https://creators.sokosauti.com/privacy" },
      { property: "og:type", content: "website" },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/privacy" },
    ],
  }),
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-6 py-16 text-foreground">
      <Link to="/" className="text-sm font-semibold text-primary hover:underline">
        ← Back to home
      </Link>
      <h1 className="mt-6 font-display text-3xl font-bold">Privacy Policy</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: June 2026</p>

      <section className="mt-8 space-y-6 text-sm leading-relaxed text-foreground/90">
        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">1. Introduction</h2>
          <p className="mt-2">
            SokoSauti Creators Hub ("we", "us", or "our") respects your privacy and is committed to protecting your personal data. This Privacy Policy explains how we collect, use, store, and safeguard your information when you use our platform.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">2. Information We Collect</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li><strong>Account information:</strong> email address, display name, username/handle, and profile details.</li>
            <li><strong>Content:</strong> videos, photos, reels, captions, and other materials you upload.</li>
            <li><strong>Usage data:</strong> views, likes, follows, subscriptions, and interactions with other creators.</li>
            <li><strong>Technical data:</strong> IP address, browser type, device information, and cookies.</li>
          </ul>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">3. How We Use Your Information</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>To provide and maintain the platform and its features.</li>
            <li>To process creator verifications, collaborations, and subscriptions.</li>
            <li>To personalize your experience and show relevant content.</li>
            <li>To communicate with you about account activity, updates, and support.</li>
            <li>To ensure safety and enforce our Terms & Conditions, including content moderation.</li>
          </ul>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">4. Content Moderation</h2>
          <p className="mt-2">
            We use automated and manual moderation systems to detect and prevent sexual content, harassment, and other prohibited material. Flagged content may be reviewed by our team and removed if it violates our guidelines.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">5. Data Sharing</h2>
          <p className="mt-2">
            We do not sell your personal data. We may share data with trusted service providers (e.g., cloud hosting, analytics) under strict confidentiality agreements, or when required by law.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">6. Data Retention</h2>
          <p className="mt-2">
            We retain your data for as long as your account is active or as needed to provide services. You may request account deletion at any time via your account settings. See{" "}
            <Link to="/delete-account" className="font-semibold text-primary hover:underline">
              how to delete your account
            </Link>{" "}
            for the steps and for what we keep.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">7. Your Rights</h2>
          <p className="mt-2">
            Depending on your jurisdiction, you may have the right to access, correct, delete, or restrict processing of your personal data. Contact us at privacy@sokosauti.com to exercise these rights.
          </p>
        </div>

        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">8. Contact Us</h2>
          <p className="mt-2">
            If you have questions about this Privacy Policy, please contact us at privacy@sokosauti.com.
          </p>
        </div>
      </section>
    </div>
  );
}
