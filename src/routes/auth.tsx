import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { piSignIn } from "@/lib/pi-auth.functions";
import { authenticateWithPi, isPiBrowser } from "@/lib/pi-client";
import { useServerFn } from "@tanstack/react-start";
import logo from "@/assets/sokosauti-logo.png.asset.json";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in with Pi Network · SokoSauti Creators Hub" },
      {
        name: "description",
        content:
          "Sign in to SokoSauti Creators Hub using your Pi Network identity. Available only in the Pi Browser.",
      },
      { property: "og:title", content: "Sign in with Pi Network · SokoSauti Creators Hub" },
      {
        property: "og:description",
        content: "Authenticate with Pi Network in the Pi Browser to access SokoSauti Creators Hub.",
      },
      { property: "og:url", content: "https://creators.sokosauti.com/auth" },
      { property: "og:type", content: "website" },
      { name: "robots", content: "noindex, follow" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/auth" }],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { user, loading } = useSession();
  const [busy, setBusy] = useState(false);
  const [inPiBrowser, setInPiBrowser] = useState<boolean | null>(null);
  const piSignInFn = useServerFn(piSignIn);
  const autoTried = useRef(false);

  useEffect(() => {
    setInPiBrowser(isPiBrowser());
  }, []);

  useEffect(() => {
    if (!loading && user) navigate({ to: "/account" });
  }, [user, loading, navigate]);

  const runPiSignIn = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // 1. Client: init Pi SDK, authenticate with username scope.
      const auth = await authenticateWithPi();
      // 2. Server: validate token against api.minepi.com and mint session.
      const { email, token_hash } = await piSignInFn({
        data: { accessToken: auth.accessToken },
      });
      // 3. Exchange the magic-link token_hash for a real Supabase session.
      const { error } = await supabase.auth.verifyOtp({
        type: "magiclink",
        email,
        token_hash,
      });
      if (error) throw error;
      toast.success(`Welcome, @${auth.user.username}!`);
      navigate({ to: "/account" });
    } catch (e: any) {
      toast.error(e?.message ?? "Pi sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  // Auto-trigger Pi authentication when the app loads inside the Pi Browser.
  useEffect(() => {
    if (autoTried.current) return;
    if (inPiBrowser !== true) return;
    if (loading || user) return;
    autoTried.current = true;
    void runPiSignIn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inPiBrowser, loading, user]);

  if (inPiBrowser === false) {
    return (
      <div className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col items-center justify-center bg-background px-6 text-center">
        <img src={logo.url} alt="" className="h-14 w-14" />
        <h1 className="mt-6 font-display text-2xl font-bold">Open in Pi Browser</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Sign in and sign up on SokoSauti Creators Hub now happens through Pi Network.
          Please head over to the <span className="font-semibold text-foreground">Pi Browser</span> to
          sign in or sign up using Pi Network.
        </p>
        <a
          href="https://minepi.com/download"
          target="_blank"
          rel="noreferrer"
          className="mt-6 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground"
        >
          Get Pi Browser
        </a>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col bg-background px-6 pt-16">
      <img src={logo.url} alt="" className="h-12 w-12" />
      <h1 className="mt-6 font-display text-3xl font-bold">Sign in with Pi Network</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Your Pi Network username is your creator identity on SokoSauti.
      </p>

      <button
        onClick={runPiSignIn}
        disabled={busy || inPiBrowser === null}
        className="mt-8 flex w-full items-center justify-center gap-2 rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {busy ? "Authenticating…" : "Continue with Pi Network"}
      </button>

      <p className="mt-6 text-center text-[11px] text-muted-foreground">
        By continuing you agree to the Terms & Conditions and Privacy Policy.
      </p>
    </div>
  );
}
