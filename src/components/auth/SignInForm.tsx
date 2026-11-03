import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { HELP_EMAIL, t } from "./copy";
import { rich } from "./rich";
import type { SignInProblem } from "./authErrors";
import { HumanCheckBanner, HumanCheckSlot, HumanRefusedBanner } from "./HumanCheckSlot";
import { sendWithToken, useHumanCheck, type HumanCheckFailure } from "./useHumanCheck";
import {
  Address,
  AuthTitle,
  Banner,
  GoogleButton,
  Lede,
  MainButton,
  OrRule,
  PasswordField,
  TextField,
  textLink,
} from "./parts";

/**
 * Sign in (creators-social SPEC §4.4, `03-signin`): one screen, one field for a creator's username or
 * email or a brand's SokoSauti username, the password with "Forgot password?" on its label row, Sign
 * in, then Google. Every credential failure is the same banner, so nothing says whether an account
 * exists. No sign-up markup here: the Android app under Play Billing shows exactly this. With the
 * human check on, each press takes a fresh token for `onSubmit` (all three kinds of sign-in: email,
 * @handle and a brand's username); Google never waits for it.
 */
export function SignInForm({
  identifier,
  onIdentifier,
  onSubmit,
  onGoogle,
  onForgot,
  footer,
}: {
  identifier: string;
  onIdentifier: (value: string) => void;
  /** Signs in; resolves with what went wrong, or null (the page has moved on). */
  onSubmit: (
    identifier: string,
    password: string,
    captchaToken?: string,
  ) => Promise<SignInProblem | null>;
  /** Starts Google; resolves false when it couldn't. */
  onGoogle: () => Promise<boolean>;
  /** Opens Forgot password, carrying what was typed in the identifier. */
  onForgot: () => void;
  /** "New here? Create account", or the Android app's link to the web. */
  footer: ReactNode;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [empty, setEmpty] = useState<{ id?: boolean; pw?: boolean }>({});
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  const [googleFailed, setGoogleFailed] = useState(false);
  const human = useHumanCheck("login");
  const [waiting, setWaiting] = useState(false);
  const [check, setCheck] = useState<HumanCheckFailure | null>(null);
  const idRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const missing = { id: !identifier.trim(), pw: !password };
    setEmpty(missing);
    setProblem(null);
    setCheck(null);
    if (missing.id) return idRef.current?.focus();
    if (missing.pw) return pwRef.current?.focus();
    setBusy(true);
    const sent = await sendWithToken(
      human.source,
      (token) => onSubmit(identifier, password, token),
      setWaiting,
    );
    setBusy(false);
    if (!sent.sent) return setCheck(sent.failure);
    const result = sent.value;
    if (!result) return;
    setProblem(result);
    if (result === "creds") {
      // The password is the likelier mistake: focus it with its text selected.
      requestAnimationFrame(() => {
        pwRef.current?.focus();
        pwRef.current?.select();
      });
    }
  };

  const google = async () => {
    if (googleBusy) return;
    setGoogleFailed(false);
    setGoogleBusy(true);
    const ok = await onGoogle();
    if (!ok) {
      setGoogleBusy(false);
      setGoogleFailed(true);
    }
  };

  const creds = problem === "creds";
  const banner =
    problem === "creds" ? (
      <Banner
        title={t("err.creds.title")}
        body={rich(t("err.creds.body"), {}, (words) => (
          <button type="button" onClick={onForgot} className={`${textLink} !inline !min-h-0 !p-0`}>
            {words}
          </button>
        ))}
      />
    ) : problem === "rate" ? (
      <Banner title={t("err.rate.title")} body={t("err.rate.body")} />
    ) : problem === "network" ? (
      <Banner title={t("err.network.title")} body={t("err.network.body")} />
    ) : problem === "suspended" ? (
      <Banner
        title={t("err.suspended.title")}
        body={rich(t("err.suspended.body"), { email: <Address>{HELP_EMAIL}</Address> })}
      />
    ) : problem === "brandTaken" ? (
      <Banner
        title={t("err.brandTaken.title")}
        body={rich(t("err.brandTaken.body"), { email: <Address>{HELP_EMAIL}</Address> })}
      />
    ) : problem === "internal" ? (
      <Banner title={t("err.internal.title")} body={t("err.internal.body")} />
    ) : problem === "human" ? (
      <HumanRefusedBanner />
    ) : check ? (
      <HumanCheckBanner failure={check} />
    ) : null;

  return (
    <>
      <AuthTitle>{t("in.title")}</AuthTitle>
      <Lede>{t("in.lede")}</Lede>
      <form noValidate onSubmit={submit} className="flex flex-col gap-[18px]">
        <TextField
          ref={idRef}
          id="auth-identifier"
          label={t("id.label")}
          value={identifier}
          onChange={(e) => {
            onIdentifier(e.target.value);
            if (empty.id) setEmpty((s) => ({ ...s, id: false }));
          }}
          placeholder={t("id.ph")}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="email"
          enterKeyHint="next"
          data-autofocus=""
          invalid={!!empty.id || creds}
          line={
            empty.id
              ? { tone: "error", text: t("err.idEmpty") }
              : { tone: "help", text: t("id.help") }
          }
        />
        <PasswordField
          ref={pwRef}
          id="auth-password"
          label={t("pw.label")}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (empty.pw) setEmpty((s) => ({ ...s, pw: false }));
          }}
          autoComplete="current-password"
          enterKeyHint="go"
          invalid={creds}
          error={empty.pw ? t("err.pwEmpty") : null}
          action={
            <button
              type="button"
              onClick={onForgot}
              className="-my-[11px] inline-flex min-h-11 items-center text-[14px] font-semibold text-foreground underline decoration-[rgb(251_248_245/0.45)] decoration-[1.5px] underline-offset-4"
            >
              {t("forgot.link")}
            </button>
          }
        />
        {banner}
        <HumanCheckSlot human={human} />
        <MainButton busy={busy} busyText={waiting ? t("check.wait") : t("in.busy")}>
          {t("in.cta")}
        </MainButton>
      </form>
      <OrRule>{t("or")}</OrRule>
      <GoogleButton busy={googleBusy} onClick={google} />
      {googleFailed && (
        <Banner className="mt-3" title={t("google.err.title")} body={t("google.err.body")} />
      )}
      {footer}
    </>
  );
}
