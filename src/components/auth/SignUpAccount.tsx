import { useRef, useState, type FormEvent } from "react";
import { looksLikeEmail } from "@/lib/auth/identifier";
import { SIGNUP_PASSWORD_MIN } from "@/lib/auth/password";
import { t } from "./copy";
import type { SignUpProblem } from "./authErrors";
import { HumanCheckBanner, HumanCheckSlot, HumanRefusedBanner } from "./HumanCheckSlot";
import { sendWithToken, useHumanCheck, type HumanCheckFailure } from "./useHumanCheck";
import {
  Agreement,
  AuthTitle,
  Banner,
  LetterDisc,
  Lede,
  MainButton,
  PasswordField,
  TextField,
  firstName,
} from "./parts";

/** What creating the account can come back with that this step shows (the rest moved the page on). */
export type AccountProblem = Exclude<SignUpProblem, "exists">;

/**
 * Sign-up step 2 (creators-social SPEC §4.4, `02f-signup-step2`): who you are (a chip back to step 1
 * with everything kept), the email and password you'll sign in with, and the two unticked boxes.
 * Nothing is sent until every field is right and both boxes are ticked; with the human check on,
 * each press then takes a fresh token for `onCreate`.
 */
export function SignUpAccount({
  name,
  handle,
  email,
  onEmail,
  password,
  onPassword,
  privacy,
  terms,
  onAgree,
  onChange,
  onCreate,
}: {
  name: string;
  handle: string;
  email: string;
  onEmail: (value: string) => void;
  password: string;
  onPassword: (value: string) => void;
  privacy: boolean;
  terms: boolean;
  onAgree: (which: "privacy" | "terms", value: boolean) => void;
  /** Back to step 1. */
  onChange: () => void;
  /** Creates the account; resolves with what to show here, or null (the page has moved on). */
  onCreate: (captchaToken?: string) => Promise<AccountProblem | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [agreeError, setAgreeError] = useState(false);
  const [banner, setBanner] = useState<"limit" | "failed" | "human" | null>(null);
  const human = useHumanCheck("signup");
  const [waiting, setWaiting] = useState(false);
  const [check, setCheck] = useState<HumanCheckFailure | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const first = firstName(name);
  const shownName = name.trim() || handle;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const mail = email.trim();
    const emailLine = !mail ? t("email.empty") : looksLikeEmail(mail) ? null : t("email.bad");
    const passwordLine =
      password.length < SIGNUP_PASSWORD_MIN ? t("pw.short", { n: SIGNUP_PASSWORD_MIN }) : null;
    const unticked = !privacy || !terms;
    setEmailError(emailLine);
    setPasswordError(passwordLine);
    setAgreeError(unticked);
    setBanner(null);
    setCheck(null);
    if (emailLine) return emailRef.current?.focus();
    if (passwordLine) return passwordRef.current?.focus();
    if (unticked) {
      return document.getElementById(privacy ? "auth-up-terms" : "auth-up-privacy")?.focus();
    }
    setBusy(true);
    const sent = await sendWithToken(human.source, (token) => onCreate(token), setWaiting);
    setBusy(false);
    if (!sent.sent) return setCheck(sent.failure);
    const problem = sent.value;
    if (problem === "weak") {
      setPasswordError(t("pw.weak"));
      passwordRef.current?.focus();
    } else if (problem === "email") {
      setEmailError(t("email.bad"));
      emailRef.current?.focus();
    } else if (problem) {
      setBanner(problem);
    }
  };

  return (
    <>
      <AuthTitle data-web-only="">
        {first ? t("up2.titleName", { first }) : t("up2.title")}
      </AuthTitle>
      <Lede data-web-only="">{t("up2.lede")}</Lede>
      <button
        type="button"
        onClick={onChange}
        aria-label={t("chip.a11y", { name: shownName, h: handle })}
        data-web-only=""
        className="-mt-1.5 mb-[22px] flex min-h-11 max-w-full items-center gap-2.5 self-start rounded-3xl bg-surface py-1 pl-1 pr-[5px] text-left shadow-[inset_0_0_0_1px_var(--hairline-strong)]"
      >
        <LetterDisc name={shownName} size="sm" />
        <span className="min-w-0 truncate text-[14.5px] font-semibold">
          {shownName}{" "}
          <small className="text-[14px] font-medium text-muted-foreground">@{handle}</small>
        </span>
        <span className="inline-flex h-[34px] flex-none items-center rounded-full bg-surface-elevated px-[13px] text-[13px] font-semibold text-muted-foreground">
          {t("chip.change")}
        </span>
      </button>
      <form noValidate onSubmit={submit} className="flex flex-col gap-[18px]" data-web-only="">
        {/* What a password manager saves as the username: the email (an @username also signs in). */}
        <input
          type="text"
          name="username"
          autoComplete="username"
          value={email.trim()}
          readOnly
          hidden
        />
        <TextField
          ref={emailRef}
          id="auth-email"
          label={t("email.label")}
          type="email"
          value={email}
          onChange={(e) => {
            onEmail(e.target.value);
            if (emailError) setEmailError(null);
          }}
          placeholder={t("email.ph")}
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          data-autofocus=""
          invalid={!!emailError}
          line={emailError ? { tone: "error", text: emailError } : null}
        />
        <PasswordField
          ref={passwordRef}
          id="auth-new-password"
          label={t("pw.label")}
          value={password}
          onChange={(e) => {
            onPassword(e.target.value);
            if (passwordError) setPasswordError(null);
          }}
          autoComplete="new-password"
          enterKeyHint="send"
          rule={SIGNUP_PASSWORD_MIN}
          error={passwordError}
        />
        <Agreement
          idPrefix="auth-up"
          privacy={privacy}
          terms={terms}
          onChange={(which, value) => {
            onAgree(which, value);
            if (agreeError && (which === "privacy" ? value && terms : value && privacy)) {
              setAgreeError(false);
            }
          }}
          error={agreeError ? t("agree.err") : null}
        />
        {banner === "limit" ? (
          <Banner title={t("up.limit.title")} body={t("up.limit.body")} />
        ) : banner === "failed" ? (
          <Banner title={t("up.failed.title")} body={t("up.failed.body")} />
        ) : banner === "human" ? (
          <HumanRefusedBanner />
        ) : check ? (
          <HumanCheckBanner failure={check} />
        ) : null}
        <HumanCheckSlot human={human} data-web-only="" />
        <MainButton busy={busy} busyText={waiting ? t("check.wait") : t("up.busy")}>
          {t("up.cta")}
        </MainButton>
      </form>
    </>
  );
}
