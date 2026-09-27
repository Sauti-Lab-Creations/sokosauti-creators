import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, Check, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import { useSession } from "@/hooks/use-session";
import { recordLegalConsent } from "@/lib/auth.functions";
import { checkHandleAvailable } from "@/lib/posts.functions";
import { piSignIn } from "@/lib/pi-auth.functions";
import { unifiedSignIn } from "@/lib/brand-auth.functions";
import { authenticateWithPi, isPiBrowser } from "@/lib/pi-client";
import { useServerFn } from "@tanstack/react-start";
import { Checkbox } from "@/components/ui/checkbox";
import logo from "@/assets/sokosauti-logo.png.asset.json";


export const Route = createFileRoute("/auth")({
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
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [acceptPrivacy, setAcceptPrivacy] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [piBusy, setPiBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [handleStatus, setHandleStatus] = useState<"idle" | "checking" | "available" | "taken" | "invalid">("idle");
  const [inPiBrowser, setInPiBrowser] = useState<boolean | null>(null);
  const checkFn = useServerFn(checkHandleAvailable);
  const piSignInFn = useServerFn(piSignIn);
  const unifiedSignInFn = useServerFn(unifiedSignIn);
  const piAutoTried = useRef(false);

  useEffect(() => { setInPiBrowser(isPiBrowser()); }, []);
  useEffect(() => { if (!loading && user) navigate({ to: "/account" }); }, [user, loading, navigate]);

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

  const runPiSignIn = async () => {
    if (piBusy) return;
    setPiBusy(true);
    try {
      const auth = await authenticateWithPi();
      const { email: _piEmail, token_hash } = await piSignInFn({
        data: { accessToken: auth.accessToken },
      });
      const { error } = await supabase.auth.verifyOtp({
        type: "magiclink",
        token_hash,
      });
      if (error) throw error;
      toast.success(`Welcome, @${auth.user.username}!`);
      navigate({ to: "/account" });
    } catch (e: any) {
      toast.error(e?.message ?? "Pi sign-in failed");
    } finally {
      setPiBusy(false);
    }
  };

  // Auto-trigger Pi authentication when the app loads inside the Pi Browser.
  useEffect(() => {
    if (piAutoTried.current) return;
    if (inPiBrowser !== true) return;
    if (loading || user) return;
    piAutoTried.current = true;
    void runPiSignIn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inPiBrowser, loading, user]);

  const handlePiClick = () => {
    if (inPiBrowser === false) {
      toast.error("Please head over to Pi Browser to sign in or sign up using Pi Network.");
      return;
    }
    void runPiSignIn();
  };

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
      navigate({ to: "/account" });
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
    const res = await lovable.auth.signInWithOAuth("google", { redirect_uri: window.location.origin });
    if (res.error) { toast.error(res.error.message ?? "Google sign-in failed"); setBusy(false); }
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
      <h1 className="mt-6 font-display text-3xl font-bold">
        {mode === "signup" ? "Become a creator" : mode === "forgot" ? "Reset your password" : "Welcome back"}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {mode === "signup"
          ? "Showcase your work. Earn from brand collabs."
          : mode === "forgot"
            ? "Enter your email and we'll send you a reset link from sokosauti.com."
            : "Sign in to keep creating."}
      </p>

      {mode !== "forgot" && (
        <>
          <button
            onClick={handlePiClick}
            disabled={piBusy || busy}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-full bg-[#7D2AE8] py-3 text-sm font-semibold text-white disabled:opacity-60"
          >
            {piBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PiIcon />}
            Continue with Pi Network
          </button>
          {inPiBrowser === false && (
            <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted-foreground">
              Pi Network sign-in only works inside the{" "}
              <span className="font-semibold text-foreground">Pi Browser</span>. Please head over to
              Pi Browser to sign in or sign up using Pi Network.
            </p>
          )}

          <button
            onClick={google}
            disabled={busy || piBusy}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-white py-3 text-sm font-semibold text-black disabled:opacity-60"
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
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Display name"
              className="w-full rounded-xl bg-surface-elevated px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary" />
            <div className="flex items-center rounded-xl bg-surface-elevated px-4 focus-within:ring-2 focus-within:ring-primary">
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
            <p className={`-mt-1 px-1 text-[11px] ${handleStatus === "taken" || handleStatus === "invalid" ? "text-destructive" : "text-muted-foreground"}`}>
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
          <div className="space-y-2 rounded-xl bg-surface-elevated p-4">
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

        <button onClick={submit} disabled={busy}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60">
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

      <p className="mt-5 text-center text-sm text-muted-foreground">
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
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.07H2.18A11 11 0 0 0 1 12c0 1.77.42 3.45 1.18 4.93l3.66-2.83z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"/></svg>
  );
}

function PiIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <text x="12" y="17" textAnchor="middle" fontSize="16" fontWeight="800" fill="white" fontFamily="serif">π</text>
    </svg>
  );
}
