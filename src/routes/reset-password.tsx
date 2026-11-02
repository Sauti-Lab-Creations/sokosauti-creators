import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { RESET_PASSWORD_MIN } from "@/lib/auth/password";
import { AuthFrame } from "@/components/auth/AuthFrame";
import { resetProblem } from "@/components/auth/authErrors";
import { t } from "@/components/auth/copy";
import {
  AuthTitle,
  Banner,
  Lede,
  MainButton,
  PasswordField,
  SwitchLine,
} from "@/components/auth/parts";
import "@/components/auth/authHistory";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Reset password · SokoSauti Creators Hub" },
      { name: "description", content: "Set a new password for your SokoSauti creator account." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ResetPasswordPage,
});

/** How long the page waits for the recovery session before saying the link has expired. */
export const RECOVERY_WAIT_MS = 10_000;

/** A recovery link Supabase refused comes back with `error=` in the hash (or the query). */
function linkRefused(): boolean {
  const { hash, search } = window.location;
  return /(?:^|[#&?])error(?:_code)?=/.test(hash) || new URLSearchParams(search).has("error");
}

/**
 * /reset-password (creators-social SPEC §4.4): "Checking your link…" until Supabase opens the
 * recovery session (`PASSWORD_RECOVERY`, `SIGNED_IN` or a session already there), then one new
 * password with its rule and Save; no session after 10 s, or a refused link, says it has expired and
 * asks for a new one on /auth's Forgot password. Saving signs you in and goes to /account.
 */
function ResetPasswordPage() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<"wait" | "ready" | "expired">("wait");
  const [accountEmail, setAccountEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [banner, setBanner] = useState<"network" | "internal" | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let settled = false;
    const ready = (mail?: string | null) => {
      settled = true;
      if (mail) setAccountEmail(mail);
      setPhase("ready");
    };
    // Supabase consumes the recovery token in the URL and emits a session.
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") ready(session?.user?.email);
    });
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) ready(data.session.user?.email);
      else if (!settled && linkRefused()) setPhase("expired");
    });
    const timer = setTimeout(() => {
      if (!settled) setPhase((p) => (p === "wait" ? "expired" : p));
    }, RECOVERY_WAIT_MS);
    return () => {
      clearTimeout(timer);
      sub.subscription.unsubscribe();
    };
  }, []);

  // A fine pointer starts in the new password; otherwise focus goes to the title, which says where
  // the page is now (the field's keyboard would cover it on a phone).
  useEffect(() => {
    if (phase === "wait") return;
    const fine = window.matchMedia?.("(pointer: fine)").matches ?? false;
    if (phase === "ready" && fine) passwordRef.current?.focus();
    else document.getElementById("auth-title")?.focus({ preventScroll: true });
  }, [phase]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBanner(null);
    if (password.length < RESET_PASSWORD_MIN) {
      setFieldError(t("pw.short", { n: RESET_PASSWORD_MIN }));
      return passwordRef.current?.focus();
    }
    setFieldError(null);
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
    } catch (err) {
      setBusy(false);
      const problem = resetProblem(err);
      if (problem === "expired") return setPhase("expired");
      if (problem === "weak" || problem === "same") {
        setFieldError(problem === "weak" ? t("pw.weak") : t("pw.same"));
        return passwordRef.current?.focus();
      }
      return setBanner(problem);
    }
    // Shown on /account, an app page (the auth pages themselves never toast).
    toast.success(t("reset.done"));
    navigate({ to: "/account" });
  };

  const newLink = () =>
    navigate({
      to: "/auth",
      search: { mode: "signin" },
      state: (prev) => ({ ...prev, authForgot: true }),
    });
  const toSignIn = () => navigate({ to: "/auth", search: { mode: "signin" } });

  return (
    <AuthFrame screen={phase}>
      <div key={phase} className="flex flex-col">
        {phase === "wait" ? (
          <>
            <AuthTitle>{t("reset.wait")}</AuthTitle>
            <span
              role="status"
              aria-label={t("reset.wait")}
              className="mt-2 h-5 w-5 animate-spin rounded-full border-[2.5px] border-[rgb(162_150_140/0.3)] border-t-muted-foreground motion-reduce:animate-none"
            />
          </>
        ) : phase === "expired" ? (
          <>
            <AuthTitle>{t("reset.expired")}</AuthTitle>
            <Lede>{t("reset.expiredBody")}</Lede>
            <MainButton type="button" onClick={newLink}>
              {t("reset.again")}
            </MainButton>
            <SwitchLine text={`[${t("back")}]`} onPress={toSignIn} />
          </>
        ) : (
          <>
            <AuthTitle>{t("reset.title")}</AuthTitle>
            <Lede>{t("reset.lede")}</Lede>
            <form noValidate onSubmit={submit} className="flex flex-col gap-[18px]">
              {/* Lets a password manager save the new password against the right account. */}
              <input
                type="text"
                name="username"
                autoComplete="username"
                value={accountEmail}
                readOnly
                hidden
              />
              <PasswordField
                ref={passwordRef}
                id="auth-reset-password"
                label={t("pw.new")}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldError) setFieldError(null);
                }}
                autoComplete="new-password"
                enterKeyHint="send"
                rule={RESET_PASSWORD_MIN}
                error={fieldError}
              />
              {banner === "network" ? (
                <Banner title={t("err.network.title")} body={t("err.network.body")} />
              ) : banner === "internal" ? (
                <Banner title={t("err.internal.title")} body={t("err.internal.body")} />
              ) : null}
              <MainButton busy={busy} busyText={t("reset.busy")}>
                {t("reset.cta")}
              </MainButton>
            </form>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
