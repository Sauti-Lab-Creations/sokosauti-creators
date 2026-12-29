import { useEffect, useRef } from "react";
import { t } from "./copy";
import { Agreement, GoogleButton } from "./parts";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), [tabindex]:not([tabindex="-1"])';

/**
 * "One thing first" (creators-social SPEC §4.4, `02g-signup-google-agree`): Google on sign-up step 1
 * with the boxes not both ticked. The same two unticked boxes as step 2 (one state), then Google.
 * Pressed with a box unticked, the unticked box is ringed and nothing starts. A dialog: focus starts
 * on the first box, stays inside, Escape closes, and focus goes back to the Google pill.
 */
export function GoogleAgreementSheet({
  privacy,
  terms,
  onAgree,
  error,
  busy,
  onContinue,
  onClose,
  returnFocus,
}: {
  privacy: boolean;
  terms: boolean;
  onAgree: (which: "privacy" | "terms", value: boolean) => void;
  error: boolean;
  busy: boolean;
  onContinue: () => void;
  onClose: () => void;
  returnFocus: React.RefObject<HTMLButtonElement | null>;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sheet = sheetRef.current;
    sheet?.querySelector<HTMLElement>("input")?.focus();
    const back = returnFocus.current;
    return () => back?.focus();
  }, [returnFocus]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      return onClose();
    }
    if (e.key !== "Tab") return;
    const items = Array.from(sheetRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div data-web-only="">
      <div aria-hidden onClick={onClose} className="auth-scrim fixed inset-0 z-[80] bg-black/60" />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-sheet-title"
        aria-describedby="auth-sheet-body"
        onKeyDown={onKeyDown}
        className="auth-sheet fixed bottom-0 left-1/2 z-[81] w-full max-w-[480px] -translate-x-1/2 rounded-t-[24px] bg-surface px-5 pb-[calc(20px+env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-1px_0_var(--hairline-strong),0_-20px_60px_-20px_rgb(0_0_0/0.8)]"
      >
        <div aria-hidden className="mx-auto mb-4 h-1 w-9 rounded-full bg-hairline-strong" />
        <h2
          id="auth-sheet-title"
          className="mb-1.5 font-auth text-[24px] font-bold tracking-[-0.03em]"
        >
          {t("sheet.title")}
        </h2>
        <p id="auth-sheet-body" className="mb-3 text-[14px] leading-[1.5] text-muted-foreground">
          {t("sheet.body")}
        </p>
        <Agreement
          idPrefix="auth-gs"
          privacy={privacy}
          terms={terms}
          onChange={onAgree}
          error={error ? t("sheet.err") : null}
        />
        <GoogleButton light busy={busy} onClick={onContinue} className="mt-3.5" />
        <button
          type="button"
          onClick={onClose}
          className="mt-2 flex h-[52px] w-full items-center justify-center rounded-full text-[15.5px] font-semibold"
        >
          {t("sheet.later")}
        </button>
      </div>
    </div>
  );
}
