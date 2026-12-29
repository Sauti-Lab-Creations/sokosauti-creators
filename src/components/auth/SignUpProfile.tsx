import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { HANDLE_MAX } from "@/lib/auth/handle";
import { t } from "./copy";
import { rich } from "./rich";
import type { HandleStatus } from "./useHandleCheck";
import {
  AuthTitle,
  Banner,
  GoogleButton,
  LetterDisc,
  MainButton,
  OrRule,
  SwitchLine,
  TextField,
  textLink,
} from "./parts";

/**
 * Sign-up step 1 (creators-social SPEC §4.4, `02-signup`): Google first (the fastest way in), then
 * the display name and the @username with its live availability, free names to tap when it is
 * taken, and a preview of the page's link. Continue goes on only with an available username; while
 * the check runs it waits and goes on by itself. Every part carries `data-web-only`: the Android app
 * under Play Billing hides sign-up from the first paint.
 */
export function SignUpProfile({
  name,
  onName,
  handle,
  status,
  suggestions,
  onHandle,
  onPick,
  onRecheck,
  onEmpty,
  onNext,
  onGoogle,
  googleBusy,
  googleFailed,
  googleRef,
  onSignIn,
}: {
  name: string;
  onName: (value: string) => void;
  handle: string;
  status: HandleStatus;
  suggestions: string[];
  onHandle: (value: string) => void;
  onPick: (handle: string) => void;
  onRecheck: () => void;
  onEmpty: () => void;
  /** Step 2. */
  onNext: () => void;
  onGoogle: () => void;
  googleBusy: boolean;
  googleFailed: boolean;
  googleRef: React.Ref<HTMLButtonElement>;
  onSignIn: () => void;
}) {
  const handleRef = useRef<HTMLInputElement>(null);
  // Continue pressed while the answer was on its way: go on when it is "available", else stop.
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    if (!waiting || status === "checking") return;
    setWaiting(false);
    if (status === "available") onNext();
    else handleRef.current?.focus();
  }, [waiting, status, onNext]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!handle) {
      onEmpty();
      return handleRef.current?.focus();
    }
    if (status === "available") return onNext();
    if (status === "checking") return setWaiting(true);
    if (status === "error" || status === "idle") {
      onRecheck();
      return setWaiting(true);
    }
    handleRef.current?.focus();
  };

  const bad = status === "taken" || status === "race" || status === "short" || status === "empty";
  const statusIcon =
    status === "checking" ? (
      <span
        aria-hidden
        className="mr-4 h-4 w-4 flex-none animate-spin rounded-full border-2 border-[rgb(162_150_140/0.3)] border-t-muted-foreground motion-reduce:animate-none"
      />
    ) : status === "available" ? (
      <CheckCircle2 aria-hidden className="mr-4 h-5 w-5 flex-none text-success-strong" />
    ) : bad ? (
      <XCircle aria-hidden className="mr-4 h-5 w-5 flex-none text-destructive-strong" />
    ) : null;

  const at = `@${handle}`;
  const line =
    status === "checking"
      ? { tone: "wait" as const, text: t("handle.checking", { h: handle }) }
      : status === "available"
        ? {
            tone: "ok" as const,
            live: "polite" as const,
            text: rich(t("handle.ok"), { handle: <b className="font-bold">{at}</b> }),
          }
        : status === "taken"
          ? {
              tone: "error" as const,
              live: "polite" as const,
              text: suggestions.length
                ? t("handle.taken", { h: handle })
                : t("handle.takenNone", { h: handle }),
            }
          : status === "race"
            ? {
                tone: "error" as const,
                live: "polite" as const,
                text: suggestions.length
                  ? t("handle.race", { h: handle })
                  : t("handle.raceNone", { h: handle }),
              }
            : status === "short"
              ? { tone: "error" as const, text: t("handle.short") }
              : status === "empty"
                ? { tone: "error" as const, text: t("handle.empty") }
                : status === "error"
                  ? {
                      tone: "error" as const,
                      text: (
                        <>
                          {t("handle.error", { h: handle })}{" "}
                          <button
                            type="button"
                            onClick={onRecheck}
                            className={cn(textLink, "!inline !min-h-0 !p-0")}
                          >
                            {t("handle.retry")}
                          </button>
                        </>
                      ),
                    }
                  : { tone: "help" as const, text: t("handle.help") };

  return (
    <>
      <AuthTitle data-web-only="">{t("up.title")}</AuthTitle>
      <GoogleButton
        ref={googleRef}
        busy={googleBusy}
        onClick={onGoogle}
        className="mt-2"
        data-web-only=""
      />
      {googleFailed && (
        <Banner
          className="mt-3"
          title={t("google.err.title")}
          body={t("google.err.body")}
          data-web-only=""
        />
      )}
      <OrRule data-web-only="">{t("orEmail")}</OrRule>
      <form noValidate onSubmit={submit} className="flex flex-col gap-[18px]" data-web-only="">
        <TextField
          id="auth-name"
          label={t("name.label")}
          optional
          value={name}
          onChange={(e) => onName(e.target.value)}
          placeholder={t("name.ph")}
          autoComplete="name"
          autoCapitalize="words"
          enterKeyHint="next"
          data-autofocus=""
        />
        <div className="flex flex-col">
          <TextField
            ref={handleRef}
            id="auth-handle"
            label={t("handle.label")}
            value={handle}
            onChange={(e) => {
              setWaiting(false);
              onHandle(e.target.value);
            }}
            placeholder={t("handle.ph")}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={HANDLE_MAX}
            enterKeyHint="next"
            invalid={bad}
            leading={
              <span aria-hidden className="pl-4 text-[16.5px] font-semibold text-primary">
                @
              </span>
            }
            status={statusIcon}
            line={line}
          />
          {(status === "taken" || status === "race") && suggestions.length > 0 && (
            <div
              role="group"
              aria-label={t("handle.free.a11y")}
              className="-mb-1.5 mt-0.5 flex flex-wrap gap-x-2"
            >
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onPick(s)}
                  className="inline-flex h-11 items-center"
                >
                  <span className="inline-flex h-9 items-center rounded-full bg-surface-elevated px-3.5 text-[14px] font-semibold shadow-[inset_0_0_0_1px_var(--hairline-strong)]">
                    @{s}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <PagePreview name={name} handle={handle} ready={status === "available"} />
        <MainButton>
          {t("continue")}
          <ArrowRight aria-hidden className="h-[19px] w-[19px]" strokeWidth={2.2} />
        </MainButton>
      </form>
      <SwitchLine text={t("switch.have")} onPress={onSignIn} data-web-only="" />
    </>
  );
}

/**
 * "Your page": what the fields make, repeated for the eye only (`aria-hidden`). The link shows the
 * handle only once it is available, never an impossible link; the display name falls back to it.
 */
export function PagePreview({
  name,
  handle,
  ready,
}: {
  name: string;
  handle: string;
  ready: boolean;
}) {
  const shown = name.trim() || (ready ? handle : "");
  return (
    <div
      aria-hidden
      className="flex items-center gap-3 rounded-[18px] bg-surface px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--hairline)]"
    >
      <LetterDisc name={shown} size="md" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-[12px] font-semibold text-quiet-foreground">{t("page.cap")}</span>
        <span
          className={cn(
            "truncate font-display text-[15.5px] tracking-[-0.01em]",
            ready ? "font-bold" : "font-medium text-quiet-foreground",
          )}
        >
          {shown || t("page.name")}
        </span>
        <span
          className={cn(
            "text-[13px] leading-[1.35] [overflow-wrap:anywhere]",
            ready ? "text-muted-foreground" : "text-quiet-foreground",
          )}
        >
          creators.sokosauti.com/c/
          <wbr />
          <b className={ready ? "font-semibold text-primary" : "font-medium"}>
            {ready ? handle : t("page.handle")}
          </b>
        </span>
      </span>
    </div>
  );
}
