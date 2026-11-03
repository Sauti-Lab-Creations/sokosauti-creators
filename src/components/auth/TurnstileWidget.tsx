import { useEffect, useRef } from "react";

// The human-check widget, ported from SokoSauti's src/components/auth/TurnstileWidget.tsx (the same
// explicit render, script retry and callbacks, and the site key in the same place, under the same
// name). The forms take the key through useHumanCheck; with none, nothing loads and nothing is drawn.

/**
 * Public site key of the human-check widget (safe in the browser; SokoSauti's is in the same file
 * there). It is also the switch: empty, no widget is drawn, nothing waits for a token and every auth
 * call is exactly as before. Set it only once the widget allows this app's hostnames, and only
 * before the owner turns CAPTCHA on in this project's sign-in settings (auth-hardening
 * BUILD-NOTES-creators.md has the order).
 */
export const TURNSTILE_SITE_KEY: string = "";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SCRIPT_SRC;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scriptPromise = null;
        reject(new Error("human check script failed to load"));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

/** The widget's callbacks beyond the token (client-side rendering options). */
export interface TurnstileEvents {
  /** The widget is drawn; its id is what turnstile.reset() takes. */
  onWidget?: ((id: string | null) => void) | undefined;
  onExpired?: (() => void) | undefined;
  onError?: (() => void) | undefined;
  onTimeout?: (() => void) | undefined;
  onBeforeInteractive?: (() => void) | undefined;
  onAfterInteractive?: (() => void) | undefined;
  onUnsupported?: (() => void) | undefined;
  /** The script never loaded (blocker, offline). */
  onLoadError?: (() => void) | undefined;
}

export type HumanAction = "login" | "signup" | "reset";

interface TurnstileWidgetProps extends TurnstileEvents {
  siteKey: string;
  onToken: (token: string | null) => void;
  action: HumanAction;
  /** "interaction-only": drawn only when a tap is needed. */
  appearance?: "always" | "execute" | "interaction-only" | undefined;
  theme?: "auto" | "light" | "dark" | undefined;
  language?: string | undefined;
  className?: string | undefined;
}

/**
 * The widget, rendered explicitly. Its token goes to Supabase Auth with the request it was made for
 * (`captchaToken`), which checks it; this app never checks or keeps it.
 */
export function TurnstileWidget({
  siteKey,
  onToken,
  action,
  appearance,
  theme = "dark",
  language,
  className = "w-full",
  ...events
}: TurnstileWidgetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const eventsRef = useRef<TurnstileEvents>(events);
  eventsRef.current = events;

  useEffect(() => {
    if (!siteKey || !ref.current) return;
    let cancelled = false;
    (async () => {
      try {
        await loadScript();
      } catch (err) {
        console.error("[human check]", err);
        if (!cancelled) eventsRef.current.onLoadError?.();
        return;
      }
      if (cancelled || !ref.current || !window.turnstile) return;
      // "flexible" needs at least 300 px; a narrower slot (a small phone with large text) gets the
      // compact box instead of a cut one.
      const width = ref.current.clientWidth;
      widgetId.current = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        action,
        theme,
        size: width > 0 && width < 300 ? "compact" : "flexible",
        ...(appearance
          ? {
              appearance,
              execution: "render",
              "refresh-expired": "auto",
              retry: "auto",
            }
          : {}),
        ...(language ? { language } : {}),
        callback: (t: string) => onTokenRef.current(t),
        "expired-callback": () => {
          onTokenRef.current(null);
          eventsRef.current.onExpired?.();
        },
        "error-callback": () => {
          onTokenRef.current(null);
          eventsRef.current.onError?.();
        },
        "timeout-callback": () => eventsRef.current.onTimeout?.(),
        "before-interactive-callback": () => eventsRef.current.onBeforeInteractive?.(),
        "after-interactive-callback": () => eventsRef.current.onAfterInteractive?.(),
        "unsupported-callback": () => eventsRef.current.onUnsupported?.(),
      });
      eventsRef.current.onWidget?.(widgetId.current);
    })();
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
      eventsRef.current.onWidget?.(null);
    };
  }, [siteKey, action, appearance, theme, language]);

  return <div ref={ref} className={className} />;
}
