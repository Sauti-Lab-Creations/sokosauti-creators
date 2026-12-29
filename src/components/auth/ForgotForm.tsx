import { useRef, useState, type FormEvent } from "react";
import { Info } from "lucide-react";
import { looksLikeEmail } from "@/lib/auth/identifier";
import { BRAND_SITE, t } from "./copy";
import { rich } from "./rich";
import { AuthTitle, Banner, FieldLine, Lede, MainButton, SwitchLine, TextField } from "./parts";

/**
 * Forgot password (creators-social SPEC §4.4, `03c-forgot`), an in-page mode of /auth: email only.
 * Prefilled when sign-in was typed with an email; when it was a username, a line says the link goes to
 * the account's email, not to that name. Whatever the address, the next screen is the same neutral
 * "If an account uses …": only a request that never arrived shows a banner.
 */
export function ForgotForm({
  initialEmail,
  fromHandle,
  onSend,
  onBack,
}: {
  initialEmail: string;
  /** The username sign-in was typed with, if it was one. */
  fromHandle: string | null;
  /** Sends the link; resolves "network" when it couldn't reach SokoSauti, else null (moved on). */
  onSend: (email: string) => Promise<"network" | null>;
  onBack: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [network, setNetwork] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const mail = email.trim();
    const line = !mail ? t("email.empty") : looksLikeEmail(mail) ? null : t("email.bad");
    setError(line);
    setNetwork(false);
    if (line) return ref.current?.focus();
    setBusy(true);
    const problem = await onSend(mail);
    setBusy(false);
    setNetwork(problem === "network");
  };

  return (
    <>
      <AuthTitle>{t("forgot.title")}</AuthTitle>
      <Lede>{t("forgot.lede")}</Lede>
      <form noValidate onSubmit={submit} className="flex flex-col gap-[18px]">
        <div className="flex flex-col">
          <TextField
            ref={ref}
            id="auth-forgot-email"
            label={t("email.label")}
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            placeholder={t("email.ph")}
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="send"
            data-autofocus=""
            invalid={!!error}
            line={error ? { tone: "error", text: error } : null}
            aria-describedby={[
              error ? "auth-forgot-email-line" : "",
              fromHandle ? "auth-forgot-from" : "",
              "auth-forgot-brand",
            ]
              .filter(Boolean)
              .join(" ")}
          />
          {fromHandle && !error && (
            <p
              id="auth-forgot-from"
              className="mx-0.5 mt-2 flex items-start gap-[7px] text-[13px] font-medium leading-[1.45] text-muted-foreground"
            >
              <Info aria-hidden className="mt-px h-4 w-4 flex-none" />
              <span>{t("forgot.fromUser", { h: fromHandle })}</span>
            </p>
          )}
          <FieldLine id="auth-forgot-brand" tone="help">
            {rich(t("forgot.brand"), {
              site: <span className="whitespace-nowrap">{BRAND_SITE}</span>,
            })}
          </FieldLine>
        </div>
        {network && <Banner title={t("err.network.title")} body={t("err.network.body")} />}
        <MainButton busy={busy} busyText={t("forgot.busy")}>
          {t("forgot.cta")}
        </MainButton>
      </form>
      <SwitchLine text={t("forgot.switch")} onPress={onBack} />
    </>
  );
}
