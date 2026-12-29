import { createFileRoute } from "@tanstack/react-router";
import { safeRedirect } from "@/lib/afterSignIn";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";
import { AuthPage, type AuthSearch } from "@/components/auth/AuthPage";

/**
 * `?mode=signin` opens the page on sign-in (the delete-account page links there);
 * anything else keeps the sign-up default, in the app too. Under "play_billing"
 * the app opens on sign-in either way. `?step=account` is sign-up's second step
 * (src/components/auth/AuthPage.tsx); any other step is dropped.
 */
export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): AuthSearch => ({
    mode: s.mode === "signin" || s.mode === "signup" ? s.mode : undefined,
    redirect: safeRedirect(s.redirect),
    step: s.step === "account" ? "account" : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Sign in · SokoSauti Creators Hub" },
      { name: "description", content: "Sign in or create your creator account on SokoSauti Creators Hub to publish work, manage collaborations and grow your audience." },
      { property: "og:title", content: "Sign in · SokoSauti Creators Hub" },
      { property: "og:description", content: "Sign in or create your creator account on SokoSauti Creators Hub to publish work, manage collaborations and grow your audience." },
      { property: "og:url", content: "https://creators.sokosauti.com/auth" },
      { property: "og:type", content: "website" },
      { name: "robots", content: "noindex, follow" },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/auth" },
    ],
  }),
  component: AuthRoutePage,
});

function AuthRoutePage() {
  // Sign-up in the Android app follows APP_PURCHASES (src/lib/appPurchases.ts): today
  // the app signs people up like the web; under "play_billing" it signs in only, and
  // sign-up is a button to the web (src/components/auth/AuthPage.tsx).
  const signupOnWeb = useAppHidesPurchases();
  return <AuthPage signupOnWeb={signupOnWeb} search={Route.useSearch()} />;
}
