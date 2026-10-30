import { forgetAfterSignIn, rememberAfterSignIn, safeRedirect } from "@/lib/afterSignIn";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Check, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import { useSession } from "@/hooks/use-session";
import { recordLegalConsent } from "@/lib/auth.functions";
import { checkHandleAvailable } from "@/lib/posts.functions";
import { unifiedSignIn } from "@/lib/brand-auth.functions";
import { useServerFn } from "@tanstack/react-start";
import { Checkbox } from "@/components/ui/checkbox";
import { OpenOnWebLink } from "@/components/app/OpenOnWebLink";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";
import { APP_SIGNUP_NOTE } from "@/lib/appModeText";
import logo from "@/assets/sokosauti-logo.png.asset.json";


/**
 * Marks sign-up markup (`data-web-only`). The Android app under Play Billing
 * (`APP_PURCHASES = "play_billing"`, src/lib/appPurchases.ts) hides it with
 * `html[data-app-mode="android"][data-app-purchases="play_billing"] [data-web-only]`
 * in styles.css, from the first paint: server-rendered markup is sign-up, and
 * that app's sign-in replaces it after hydration. Only the marker is added; it
 * styles nothing on the web, nor in the app today ("web_checkout").
 */
const signupOnly = (mode: "signin" | "signup" | "forgot") => (mode === "signup" ? "" : undefined);

/**
 * `?mode=signin` opens the page on sign-in (the delete-account page links there);
 * anything else keeps the sign-up default, in the app too. Under "play_billing"
 * the app opens on sign-in either way.
 */
type AuthSearch = { mode?: "signin" | "signup"; redirect?: string };

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): AuthSearch => ({
    mode: s.mode === "signin" || s.mode === "signup" ? s.mode : undefined,
    redirect: safeRedirect(s.redirect),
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

function AuthPage() {
  const navigate = useNavigate();
  const { user, loading } = useSession();
  // Sign-up in the Android app follows APP_PURCHASES (src/lib/appPurchases.ts): today
  // the app signs people up like the web; under "play_billing" it signs in only, and
  // sign-up is a button to the web (see below).
  const signupOnWeb = useAppHidesPurchases();
  const search = Route.useSearch();
  const [pageMode, setMode] = useState<"signin" | "signup" | "forgot">(
    search.mode === "signin" ? "signin" : "signup",
  );
  const mode = signupOnWeb && pageMode === "signup" ? "signin" : pageMode;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [handleStatus, setHandleStatus] = useState<"idle" | "checking" | "available" | "taken" | "invalid">("idle");
  const checkFn = useServerFn(checkHandleAvailable);
  const unifiedSignInFn = useServerFn(unifiedSignIn);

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

  const normalizeHandle = (v: string) =>
    v.replace(/^@+/, "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24);

  // Debounced username availability check
  useEffect(() => {
    if (mode !== "signup") return;
    const h = normalizeHandle(handle);
    if (!h) { setHandleStatus("idle"); return; }
    if (h.length < 3) { setHandleStatus("invalid"); return; }
    setHandleStatus("checking");
    const t = setTimeout(async () => {
      try {
        const res = await checkFn({ data: { handle: h } });
        setHandleStatus(res.available ? "available" : "taken");
      } catch { setHandleStatus("idle"); }
    }, 400);
    return () => clearTimeout(t);
  }, [handle, mode, checkFn]);

  const submit = async () => {
    setBusy(true);
    try {
      if (mode === "forgot") {
        if (!email) throw new Error("Enter the email on your account");
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: typeof window !== "undefined" ? `${window.location.origin}/reset-password` : undefined,
        });
        if (error) throw error;
        setSentTo(email);
        toast.success("Password reset link sent");
        return;
      }
      if (mode === "signup") {
        if (!acceptPrivacy || !acceptTerms) {
          throw new Error("You must agree to the Privacy Policy and Terms & Conditions to sign up.");
        }
        const cleanHandle = normalizeHandle(handle);
        if (!cleanHandle || cleanHandle.length < 3) {
          throw new Error("Username must be at least 3 characters (letters, numbers, _)");
        }
        // Re-check availability at submit time to avoid races
        const avail = await checkFn({ data: { handle: cleanHandle } });
        if (!avail.available) {
          setHandleStatus("taken");
          throw new Error(`Username @${cleanHandle} is already taken. Please pick another.`);
        }

        const { data, error } = await supabase.auth.signUp({
          email, password,
          options: {
            emailRedirectTo: typeof window !== "undefined" ? window.location.origin : undefined,
            data: {
              display_name: displayName || cleanHandle,
              handle: cleanHandle,
            },
          },
        });
        if (error) throw error;
        // If email confirmation is required, no session yet — show "check your inbox" state.
        if (!data.session) {
          setSentTo(email);
          toast.success("Verification email sent");
          return;
        }
        toast.success(`Welcome @${cleanHandle}!`);
        await recordLegalConsent({ data: {} });
      } else {
        const result = await unifiedSignInFn({ data: { identifier: email, password } });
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
        toast.success("Welcome back");
      }
      done();
    } catch (e: any) {
      toast.error(e?.message ?? "Auth failed");
    } finally { setBusy(false); }
  };

  const google = async () => {
    if (mode === "signup" && (!acceptPrivacy || !acceptTerms)) {
      toast.error("You must agree to the Privacy Policy and Terms & Conditions to sign up.");
      return;
    }
    setBusy(true);
    rememberAfterSignIn(search.redirect);
    const res = await lovable.auth.signInWithOAuth("google", { redirect_uri: window.location.origin });
    if (res.error) { forgetAfterSignIn(); toast.error(res.error.message ?? "Google sign-in failed"); setBusy(false); }
  };

  // After signup, show a "check your email" confirmation screen
  if (sentTo && mode !== "forgot") {
    return (
      <div className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col bg-background px-6 pt-16">
        <img src={logo.url} alt="" className="h-12 w-12" />
        <h1 className="mt-6 font-display text-3xl font-bold">Check your email</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          We sent a verification link to <span className="font-semibold text-foreground">{sentTo}</span> from{" "}
          <span className="font-semibold text-foreground">no-reply@sokosauti.com</span>. Tap it to activate your account.
        </p>
        <p className="mt-3 text-xs text-muted-foreground">
          Didn't get it? Check spam, or wait a minute and try again.
        </p>
        <button
          onClick={() => { setSentTo(null); setMode("signin"); }}
          className="mt-8 rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground"
        >
          Back to sign in
        </button>
      </div>
    );
  }


  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col bg-background px-6 pt-16">
      <img src={logo.url} alt="" className="h-12 w-12" />
      <h1 className="mt-6 font-display text-3xl font-bold" data-web-only={signupOnly(mode)}>
        {mode === "signup" ? "Become a creator" : mode === "forgot" ? "Reset your password" : "Welcome back"}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground" data-web-only={signupOnly(mode)}>
        {mode === "signup"
          ? "Showcase your work. Earn from brand collabs."
          : mode === "forgot"
            ? "Enter your email and we'll send you a reset link from sokosauti.com."
            : "Sign in to keep creating."}
      </p>

      {mode !== "forgot" && (
        <>
          <button
            onClick={google}
            disabled={busy}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-white py-3 text-sm font-semibold text-black disabled:opacity-60"
          >
            <GoogleIcon /> Continue with Google
          </button>

          <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-wider text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or email <span className="h-px flex-1 bg-border" />
          </div>
        </>
      )}

      <div className="space-y-3">
        {mode === "signup" && (
          <>
            <input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Display name"
              data-web-only=""
              className="w-full rounded-xl bg-surface-elevated px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary"
            />
            <div
              data-web-only=""
              className="flex items-center rounded-xl bg-surface-elevated px-4 focus-within:ring-2 focus-within:ring-primary"
            >
              <span className="text-sm font-semibold text-primary">@</span>
              <input
                value={handle}
                onChange={(e) => setHandle(normalizeHandle(e.target.value))}
                placeholder="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full bg-transparent py-3 pl-1 text-sm outline-none"
              />
              {handleStatus === "checking" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              {handleStatus === "available" && <Check className="h-4 w-4 text-emerald-500" />}
              {handleStatus === "taken" && <X className="h-4 w-4 text-destructive" />}
            </div>
            <p
              data-web-only=""
              className={`-mt-1 px-1 text-[11px] ${handleStatus === "taken" || handleStatus === "invalid" ? "text-destructive" : "text-muted-foreground"}`}
            >
              {handleStatus === "taken"
                ? `@${normalizeHandle(handle)} is already taken — try another.`
                : handleStatus === "available"
                  ? `@${normalizeHandle(handle)} is available!`
                  : handleStatus === "invalid"
                    ? "Username must be at least 3 characters."
                    : "Pick a unique username — this is how other creators will find you."}
            </p>

          </>
        )}
        <label htmlFor="auth-identifier" className="sr-only">
          {mode === "signin" ? "Creator Username / Brand Username" : "Email"}
        </label>
        <input id="auth-identifier" value={email} onChange={(e) => setEmail(e.target.value)} type={mode === "signin" ? "text" : "email"} placeholder={mode === "signin" ? "Creator Username / Brand Username" : "Email"}
          className={mode === "forgot" ? "mt-6 w-full rounded-xl bg-surface-elevated px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary" : "w-full rounded-xl bg-surface-elevated px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary"} />
        {mode !== "forgot" && (
          <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="Password"
            className="w-full rounded-xl bg-surface-elevated px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary" />
        )}

        {mode === "signin" && (
          <div className="flex justify-end">
            <button onClick={() => { setMode("forgot"); setSentTo(null); }} className="text-xs font-semibold text-primary">
              Forgot password?
            </button>
          </div>
        )}

        {mode === "signup" && (
          <div data-web-only="" className="space-y-2 rounded-xl bg-surface-elevated p-4">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={acceptPrivacy}
                onCheckedChange={(v) => setAcceptPrivacy(v === true)}
                className="mt-0.5"
              />
              <span className="text-xs text-muted-foreground leading-relaxed">
                I agree to the{" "}
                <Link to="/privacy" className="font-semibold text-primary underline">
                  Privacy Policy
                </Link>
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <Checkbox
                checked={acceptTerms}
                onCheckedChange={(v) => setAcceptTerms(v === true)}
                className="mt-0.5"
              />
              <span className="text-xs text-muted-foreground leading-relaxed">
                I agree to the{" "}
                <Link to="/terms" className="font-semibold text-primary underline">
                  Terms & Conditions
                </Link>
              </span>
            </label>
          </div>
        )}

        <button
          onClick={submit}
          disabled={busy}
          data-web-only={signupOnly(mode)}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {mode === "signup" ? "Create account" : mode === "forgot" ? "Send reset link" : "Sign in"}
        </button>

        {mode === "forgot" && sentTo && (
          <p className="rounded-xl bg-surface-elevated p-3 text-xs text-muted-foreground">
            Reset link sent to <span className="font-semibold text-foreground">{sentTo}</span> from{" "}
            <span className="font-semibold text-foreground">no-reply@sokosauti.com</span>. Check your inbox.
          </p>
        )}
      </div>

      {signupOnWeb && mode === "signin" ? (
        <div className="mt-6 space-y-2 text-center">
          <p className="text-sm text-muted-foreground">New to SokoSauti Creators?</p>
          <OpenOnWebLink
            target={{ kind: "signup" }}
            className="flex w-full items-center justify-center rounded-full border border-border bg-surface-elevated py-3 text-sm font-semibold text-foreground"
          >
            Create your account
          </OpenOnWebLink>
          <p className="text-xs text-muted-foreground">{APP_SIGNUP_NOTE}</p>
        </div>
      ) : (
        <p
          className="mt-5 text-center text-sm text-muted-foreground"
          data-web-only={mode !== "forgot" ? "" : undefined}
        >
          {mode === "forgot" ? (
            <>
              Remembered it?{" "}
              <button onClick={() => { setMode("signin"); setSentTo(null); }} className="font-semibold text-primary">
                Back to sign in
              </button>
            </>
          ) : (
            <>
              {mode === "signup" ? "Already a creator? " : "New here? "}
              <button onClick={() => setMode(mode === "signup" ? "signin" : "signup")} className="font-semibold text-primary">
                {mode === "signup" ? "Sign in" : "Create account"}
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.07H2.18A11 11 0 0 0 1 12c0 1.77.42 3.45 1.18 4.93l3.66-2.83z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"/></svg>
  );
}
