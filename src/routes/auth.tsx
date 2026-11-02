import { forgetAfterSignIn, rememberAfterSignIn, safeRedirect } from "@/lib/afterSignIn";
import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Globe } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import { useSession } from "@/hooks/use-session";
import { recordLegalConsent } from "@/lib/auth.functions";
import { checkHandleAvailable } from "@/lib/posts.functions";
import { unifiedSignIn } from "@/lib/brand-auth.functions";
import { useServerFn } from "@tanstack/react-start";
import { OpenOnWebLink } from "@/components/app/OpenOnWebLink";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";
import { APP_SIGNUP_NOTE } from "@/lib/appModeText";
import { isEmailIdentifier, signInIdentifier } from "@/lib/auth/identifier";
import { cn } from "@/lib/utils";
import { AuthFrame } from "@/components/auth/AuthFrame";
import { CheckEmail } from "@/components/auth/CheckEmail";
import { ForgotForm } from "@/components/auth/ForgotForm";
import { GoogleAgreementSheet } from "@/components/auth/GoogleAgreementSheet";
import { SignInForm } from "@/components/auth/SignInForm";
import { SignUpAccount, type AccountProblem } from "@/components/auth/SignUpAccount";
import { SignUpProfile } from "@/components/auth/SignUpProfile";
import { StepRail, SwitchLine } from "@/components/auth/parts";
import {
  forgotProblem,
  signInProblem,
  signUpProblem,
  type SignInProblem,
} from "@/components/auth/authErrors";
import { useHandleCheck } from "@/components/auth/useHandleCheck";
import { t } from "@/components/auth/copy";
import "@/components/auth/authHistory";

/**
 * Marks sign-up markup (`data-web-only`). The Android app under Play Billing
 * (`APP_PURCHASES = "play_billing"`, src/lib/appPurchases.ts) hides it with
 * `html[data-app-mode="android"][data-app-purchases="play_billing"] [data-web-only]`
 * in styles.css, from the first paint: server-rendered markup is sign-up, and
 * that app's sign-in replaces it after hydration. Only the marker is added; it
 * styles nothing on the web, nor in the app today ("web_checkout"). Each sign-up
 * screen's content is marked as a whole here, and its parts (the step rail, the
 * Google pill, the forms, the switch line, the Google sheet) carry it too.
 */
const signupOnly = (mode: "signin" | "signup" | "forgot") => (mode === "signup" ? "" : undefined);

/**
 * `?mode=signin` opens the page on sign-in (the delete-account page links there);
 * anything else keeps the sign-up default, in the app too. Under "play_billing"
 * the app opens on sign-in either way. `?step=account` is sign-up's second step,
 * pushed by Continue so Back (Android's too) returns to the first with everything
 * typed kept in memory; nothing typed is ever put in the URL.
 */
type AuthSearch = { mode?: "signin" | "signup"; redirect?: string; step?: "account" };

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
  component: AuthPage,
});

type Screen = "signin" | "forgot" | "forgotSent" | "up1" | "up2" | "sent";

/** Which way a screen change slides: deeper screens come in from the right. */
const DEPTH: Record<Screen, number> = {
  signin: 0,
  up1: 0,
  forgot: 1,
  up2: 1,
  forgotSent: 2,
  sent: 2,
};

/** Values a test renders the page with (step 2, the Google sheet). Never set by the app. */
export type AuthPreset = {
  name?: string;
  /** Rendered as already available. */
  handle?: string;
  email?: string;
  sheet?: boolean;
};

export function AuthPage({ preset }: { preset?: AuthPreset } = {}) {
  const navigate = useNavigate();
  const { user, loading } = useSession();
  // Sign-up in the Android app follows APP_PURCHASES (src/lib/appPurchases.ts): today
  // the app signs people up like the web; under "play_billing" it signs in only, and
  // sign-up is a button to the web (see below).
  const signupOnWeb = useAppHidesPurchases();
  const search = Route.useSearch();
  // /reset-password's "Send a new link" arrives on sign-in with Forgot password open.
  const location = useLocation();
  const [pageMode, setMode] = useState<"signin" | "signup" | "forgot">(() =>
    search.mode === "signin" ? (location.state?.authForgot ? "forgot" : "signin") : "signup",
  );
  const mode = signupOnWeb && pageMode === "signup" ? "signin" : pageMode;

  const checkFn = useServerFn(checkHandleAvailable);
  const unifiedSignInFn = useServerFn(unifiedSignIn);

  // Sign in and Forgot password.
  const [identifier, setIdentifier] = useState("");
  const [forgotFrom, setForgotFrom] = useState<{ email: string; handle: string | null }>({
    email: "",
    handle: null,
  });
  // Sign-up: both steps' values live here, so Back, Change and the Google sheet keep them.
  const [name, setName] = useState(preset?.name ?? "");
  const handleCheck = useHandleCheck(
    useCallback(
      async (handle: string) => (await checkFn({ data: { handle } })).available,
      [checkFn],
    ),
    preset?.handle ? { handle: preset.handle, status: "available" } : undefined,
  );
  const [email, setEmail] = useState(preset?.email ?? "");
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState({ privacy: false, terms: false });
  const [sheetOpen, setSheetOpen] = useState(preset?.sheet ?? false);
  const [sheetError, setSheetError] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleFailed, setGoogleFailed] = useState(false);
  const googleRef = useRef<HTMLButtonElement>(null);
  // Step 2 was pushed in this visit, so "Change" can go back through history.
  const pushedStep = useRef(false);
  const [sent, setSent] = useState<{ kind: "signup" | "forgot"; email: string } | null>(null);

  const profileReady = handleCheck.status === "available";
  const screen: Screen =
    mode === "forgot"
      ? sent?.kind === "forgot"
        ? "forgotSent"
        : "forgot"
      : mode === "signin"
        ? "signin"
        : sent?.kind === "signup"
          ? "sent"
          : search.step === "account" && profileReady
            ? "up2"
            : "up1";

  // After sign-in: the page that sent the person here, else their account.
  const done = () => {
    forgetAfterSignIn();
    if (search.redirect) window.location.assign(search.redirect);
    else navigate({ to: "/account" });
  };
  useEffect(() => {
    if (!loading && user) done();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, loading]);

  const stepSearch = (step?: "account") => ({ mode: search.mode, redirect: search.redirect, step });
  // `?step=account` with nothing in memory (a reload, a shared link, a username lost in a race):
  // back to step 1 in place, so Back doesn't return to an empty step 2.
  const staleStep = mode === "signup" && !sent && search.step === "account" && !profileReady;
  useEffect(() => {
    if (staleStep) navigate({ to: "/auth", search: stepSearch(), replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleStep]);

  // The slide between screens, chosen while rendering so the new screen never paints unmoved first.
  const [slide, setSlide] = useState<{ screen: Screen; dir: "fwd" | "back" | null }>({
    screen,
    dir: null,
  });
  if (slide.screen !== screen) {
    setSlide({ screen, dir: DEPTH[screen] >= DEPTH[slide.screen] ? "fwd" : "back" });
  }

  // Focus on each screen: a fine pointer gets the first field; touch gets the title (its keyboard
  // would cover the page). On first load, only a fine pointer's empty first field.
  const firstScreen = useRef(true);
  useEffect(() => {
    const fine = window.matchMedia?.("(pointer: fine)").matches ?? false;
    const field = fine ? document.querySelector<HTMLInputElement>("[data-autofocus]") : null;
    if (firstScreen.current) {
      firstScreen.current = false;
      if (field && !field.value) field.focus();
      return;
    }
    if (field) field.focus();
    else document.getElementById("auth-title")?.focus({ preventScroll: true });
  }, [screen]);
  // The username went between step 1 and Create account: step 1 says so under the field.
  useEffect(() => {
    if (handleCheck.status === "race") document.getElementById("auth-handle")?.focus();
  }, [handleCheck.status]);

  // ---- Google (sign-in, and sign-up once both boxes are ticked) ----
  const startGoogle = async (): Promise<boolean> => {
    rememberAfterSignIn(search.redirect);
    try {
      const res = await lovable.auth.signInWithOAuth("google", {
        redirect_uri: window.location.origin,
      });
      if (!res.error) return true;
    } catch {
      /* shown as Google's failure below */
    }
    forgetAfterSignIn();
    return false;
  };
  const signUpWithGoogle = async () => {
    if (googleBusy) return;
    setGoogleFailed(false);
    setGoogleBusy(true);
    if (await startGoogle()) return;
    setGoogleBusy(false);
    setSheetOpen(false);
    setGoogleFailed(true);
  };
  // Step 1's Google: the boxes first, in the sheet, unless both are already ticked (back from step 2).
  const onSignUpGoogle = () => {
    if (agree.privacy && agree.terms) return void signUpWithGoogle();
    setSheetError(false);
    setSheetOpen(true);
  };
  const onAgree = (which: "privacy" | "terms", value: boolean) => {
    const next = { ...agree, [which]: value };
    setAgree(next);
    if (next.privacy && next.terms) setSheetError(false);
  };

  // ---- Sign in ----
  const signIn = async (typed: string, pass: string): Promise<SignInProblem | null> => {
    // A username typed as "@iam_ian" is a username: one leading "@" goes before the server sees it.
    const id = signInIdentifier(typed);
    // Nothing that short or that long is an account (the server's limits); same words, no request.
    if (id.length < 2 || id.length > 254 || pass.length > 256) return "creds";
    try {
      const result = await unifiedSignInFn({ data: { identifier: id, password: pass } });
      if (result.kind === "creator") {
        const { error } = await supabase.auth.setSession({
          access_token: result.access_token,
          refresh_token: result.refresh_token,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.verifyOtp({
          type: "magiclink",
          token_hash: result.token_hash,
        });
        if (error) throw error;
      }
    } catch (e) {
      return signInProblem(e);
    }
    done();
    return null;
  };

  const openForgot = () => {
    const id = signInIdentifier(identifier);
    setForgotFrom(
      isEmailIdentifier(id) ? { email: id, handle: null } : { email: "", handle: id || null },
    );
    setSent(null);
    setMode("forgot");
  };
  const sendReset = async (address: string): Promise<"network" | null> => {
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(address, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error && forgotProblem(error)) return "network";
    } catch (e) {
      if (forgotProblem(e)) return "network";
    }
    // The same answer whether or not the address has an account.
    setSent({ kind: "forgot", email: address });
    return null;
  };
  const backToSignIn = () => {
    setSent(null);
    setMode("signin");
    if (search.step) navigate({ to: "/auth", search: stepSearch(), replace: true });
  };

  // ---- Sign up ----
  const toAccountStep = () => {
    pushedStep.current = true;
    navigate({ to: "/auth", search: stepSearch("account") });
  };
  const toProfileStep = () => {
    if (pushedStep.current) {
      pushedStep.current = false;
      window.history.back();
    } else {
      navigate({ to: "/auth", search: stepSearch(), replace: true });
    }
  };
  const createAccount = async (): Promise<AccountProblem | null> => {
    const handle = handleCheck.handle;
    // Re-checked just before (another sign-up may have taken it since step 1).
    try {
      if (!(await handleCheck.confirmFree())) {
        // Step 1 says so, with free names; the stale step effect takes the page there.
        void handleCheck.lost();
        return null;
      }
    } catch {
      return "failed";
    }
    const address = email.trim();
    try {
      const { data, error } = await supabase.auth.signUp({
        email: address,
        password,
        options: {
          emailRedirectTo: window.location.origin,
          data: {
            display_name: name.trim() || handle,
            handle,
          },
        },
      });
      if (error) throw error;
      // If email confirmation is required, no session yet: "Check your email".
      if (!data.session) {
        setSent({ kind: "signup", email: address });
        return null;
      }
    } catch (e) {
      const problem = signUpProblem(e);
      // An address that already has an account gets the same result as a new one.
      if (problem !== "exists") return problem;
      setSent({ kind: "signup", email: address });
      return null;
    }
    try {
      await recordLegalConsent({ data: {} });
    } catch {
      /* the session is open; the page moves on as it always has */
    }
    done();
    return null;
  };

  const railStep = screen === "up1" ? 1 : screen === "up2" ? 2 : screen === "sent" ? 3 : null;
  const rail = railStep ? <StepRail step={railStep} /> : undefined;

  const signInFooter = signupOnWeb ? (
    <div className="mt-4 text-center">
      <p className="mb-2.5 text-[14.5px] text-muted-foreground">{t("app.new")}</p>
      <OpenOnWebLink
        target={{ kind: "signup" }}
        className="flex h-[52px] w-full items-center justify-center gap-2 rounded-full text-[15.5px] font-semibold text-foreground shadow-[inset_0_0_0_1px_var(--hairline-strong)]"
      >
        <Globe aria-hidden className="h-[19px] w-[19px]" />
        {t("app.cta")}
      </OpenOnWebLink>
      <p className="mt-2.5 text-[12.5px] leading-[1.45] text-quiet-foreground">{APP_SIGNUP_NOTE}</p>
    </div>
  ) : (
    <SwitchLine text={t("switch.new")} onPress={() => setMode("signup")} data-web-only="" />
  );

  return (
    <AuthFrame rail={rail} screen={screen}>
      <div
        key={screen}
        data-web-only={signupOnly(mode)}
        className={cn(
          "flex flex-col",
          slide.dir === "fwd" && "auth-step-fwd",
          slide.dir === "back" && "auth-step-back",
        )}
      >
        {screen === "signin" ? (
          <SignInForm
            identifier={identifier}
            onIdentifier={setIdentifier}
            onSubmit={signIn}
            onGoogle={startGoogle}
            onForgot={openForgot}
            footer={signInFooter}
          />
        ) : screen === "forgot" ? (
          <ForgotForm
            initialEmail={forgotFrom.email}
            fromHandle={forgotFrom.handle}
            onSend={sendReset}
            onBack={backToSignIn}
          />
        ) : screen === "forgotSent" || screen === "sent" ? (
          <CheckEmail
            kind={screen === "sent" ? "signup" : "forgot"}
            email={sent?.email ?? ""}
            onBack={backToSignIn}
          />
        ) : screen === "up2" ? (
          <SignUpAccount
            name={name}
            handle={handleCheck.handle}
            email={email}
            onEmail={setEmail}
            password={password}
            onPassword={setPassword}
            privacy={agree.privacy}
            terms={agree.terms}
            onAgree={onAgree}
            onChange={toProfileStep}
            onCreate={createAccount}
          />
        ) : (
          <SignUpProfile
            name={name}
            onName={setName}
            handle={handleCheck.handle}
            status={handleCheck.status}
            suggestions={handleCheck.suggestions}
            onHandle={handleCheck.setHandle}
            onPick={handleCheck.pick}
            onRecheck={handleCheck.recheck}
            onEmpty={handleCheck.flagEmpty}
            onNext={toAccountStep}
            onGoogle={onSignUpGoogle}
            googleBusy={googleBusy}
            googleFailed={googleFailed}
            googleRef={googleRef}
            onSignIn={() => setMode("signin")}
          />
        )}
      </div>
      {screen === "up1" && sheetOpen && (
        <GoogleAgreementSheet
          privacy={agree.privacy}
          terms={agree.terms}
          onAgree={onAgree}
          error={sheetError}
          busy={googleBusy}
          onContinue={() => {
            if (agree.privacy && agree.terms) void signUpWithGoogle();
            else setSheetError(true);
          }}
          onClose={() => setSheetOpen(false)}
          returnFocus={googleRef}
        />
      )}
    </AuthFrame>
  );
}
