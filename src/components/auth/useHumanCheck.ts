// The human check behind sign-in, sign-up step 2 and forgot password, ported from SokoSauti's
// src/components/auth/useHumanCheck.ts. The widget is invisible unless a tap is needed (appearance
// "interaction-only"); the token is held quietly, and a form sent before it arrives waits for it
// ("Checking…") instead of sitting disabled.
//
// Rules:
// - while no site key is set (`TURNSTILE_SITE_KEY` in ./TurnstileWidget.tsx) the check is off:
//   no widget, no waiting, and every request goes exactly as before (`sendWithToken(null, …)`);
// - with it on, nothing guarded is sent without a token;
// - a token is single-use, so after every request that took one, success or failure, fresh() drops
//   it and asks for a new one; a client-side validation error never takes or resets it;
// - a token near the end of its 300 s life (older than TOKEN_MAX_AGE_MS) is never sent;
// - this app never verifies a token itself: Supabase Auth does, on the request it rides on.
//
// HumanCheck is plain TypeScript (unit-tested with a fake widget API); useHumanCheck() binds one to
// React and to the TurnstileWidget's props.
import { useEffect, useState, useSyncExternalStore } from "react";
import { humanCheckOn } from "@/lib/auth/humanCheck";
import { TURNSTILE_SITE_KEY, type HumanAction } from "./TurnstileWidget";

export type HumanCheckStatus =
  | "running"
  | "ready"
  | "interactive"
  | "error"
  | "blocked"
  | "unsupported";

/** Why a token couldn't be had: what the form's banner says. */
export type HumanCheckFailure = "timeout" | "error" | "blocked" | "unsupported";

/** Why awaitToken() gave up: the check failed, or the form went away (aborted). */
export class HumanCheckError extends Error {
  constructor(public reason: HumanCheckFailure | "aborted") {
    super(`human check: ${reason}`);
    this.name = "HumanCheckError";
  }
}

/** How long a press waits for the widget (not counting time spent on its tap box). */
export const HUMAN_CHECK_TIMEOUT_MS = 20_000;

/**
 * A token is valid for 300 s and is checked when the request reaches the check (on the creator path:
 * browser, Worker, Supabase Auth, then the check). One older than this is dropped and a fresh one asked
 * for, so a slow press never sends one that expires on the way (SokoSauti's check does the same).
 */
export const TOKEN_MAX_AGE_MS = 270_000;

type WidgetApi = { reset: (id: string) => void };

type Waiter = {
  resolve: (token: string) => void;
  reject: (error: HumanCheckError) => void;
  remaining: number;
  startedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  cleanup: () => void;
};

export type HumanCheckSnapshot = {
  status: HumanCheckStatus;
  hasToken: boolean;
  /** Bumped by retry() when there is no widget to reset (the script failed): it is mounted again. */
  generation: number;
};

export class HumanCheck {
  token: string | null = null;
  /** When the held token arrived (this.now()). */
  private tokenAt = 0;
  status: HumanCheckStatus = "running";
  widgetId: string | null = null;
  generation = 0;
  private waiters = new Set<Waiter>();
  private listeners = new Set<() => void>();
  private snap: HumanCheckSnapshot = { status: "running", hasToken: false, generation: 0 };

  constructor(
    private api: () => WidgetApi | undefined = () =>
      typeof window === "undefined" ? undefined : window.turnstile,
    private timeoutMs: number = HUMAN_CHECK_TIMEOUT_MS,
    private now: () => number = () => Date.now(),
  ) {}

  // ── store (useSyncExternalStore) ──
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = (): HumanCheckSnapshot => this.snap;
  private emit() {
    const next = { status: this.status, hasToken: !!this.token, generation: this.generation };
    if (
      next.status !== this.snap.status ||
      next.hasToken !== this.snap.hasToken ||
      next.generation !== this.snap.generation
    ) {
      this.snap = next;
      this.listeners.forEach((l) => l());
    }
  }

  // ── the widget's callbacks ──
  onWidget = (id: string | null) => {
    this.widgetId = id;
  };
  onToken = (token: string | null) => {
    if (!token) {
      this.token = null;
      if (this.status === "ready") this.status = "running";
      this.emit();
      return;
    }
    this.token = token;
    this.tokenAt = this.now();
    this.status = "ready";
    this.emit();
    for (const w of [...this.waiters]) this.settle(w, () => w.resolve(token));
  };
  /** The token aged out (300 s); refresh-expired "auto" fetches a new one by itself. */
  onExpired = () => {
    this.token = null;
    if (this.status === "ready") this.status = "running";
    this.emit();
  };
  onError = () => this.fail("error", "error");
  onTimeout = () => this.fail("error", "error");
  onUnsupported = () => this.fail("unsupported", "unsupported");
  onLoadError = () => this.fail("blocked", "blocked");
  /** A tap is needed: the clock of every waiting press stops until it is done. */
  onBeforeInteractive = () => {
    this.status = "interactive";
    this.emit();
    for (const w of this.waiters) this.pause(w);
  };
  onAfterInteractive = () => {
    this.status = this.token ? "ready" : "running";
    this.emit();
    for (const w of this.waiters) this.arm(w);
  };

  // ── what the forms call ──
  /**
   * The token, at once if held; otherwise when the widget gives one. Rejects with `timeout` after
   * 20 s of waiting (paused while the tap box shows), `error` / `blocked` / `unsupported` when the
   * check cannot finish, and `aborted` when the signal aborts or the form goes away. A held token older
   * than TOKEN_MAX_AGE_MS is dropped first (the widget is reset) and the press waits for the next one.
   */
  awaitToken(signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) return Promise.reject(new HumanCheckError("aborted"));
    if (this.token && this.now() - this.tokenAt > TOKEN_MAX_AGE_MS) this.fresh();
    if (this.token) return Promise.resolve(this.token);
    if (this.status === "error" || this.status === "blocked" || this.status === "unsupported") {
      return Promise.reject(new HumanCheckError(this.status));
    }
    return new Promise<string>((resolve, reject) => {
      const onAbort = () => this.settle(waiter, () => reject(new HumanCheckError("aborted")));
      const waiter: Waiter = {
        resolve,
        reject,
        remaining: this.timeoutMs,
        startedAt: this.now(),
        timer: null,
        cleanup: () => signal?.removeEventListener("abort", onAbort),
      };
      signal?.addEventListener("abort", onAbort);
      this.waiters.add(waiter);
      if (this.status !== "interactive") this.arm(waiter);
    });
  }

  /** After every request that took the token: drop it and ask for a new one. */
  fresh() {
    this.token = null;
    if (this.status === "ready") this.status = "running";
    const id = this.widgetId;
    if (id) this.api()?.reset(id);
    this.emit();
  }

  /** The press after a failed check: start the check over. */
  retry() {
    this.token = null;
    this.status = "running";
    const id = this.widgetId;
    if (id) this.api()?.reset(id);
    else this.generation += 1;
    this.emit();
  }

  /** The form went away: nobody is waiting any more. */
  dispose() {
    for (const w of [...this.waiters]) {
      this.settle(w, () => w.reject(new HumanCheckError("aborted")));
    }
  }

  // ── internals ──
  private fail(status: HumanCheckStatus, reason: HumanCheckFailure) {
    this.token = null;
    this.status = status;
    this.emit();
    for (const w of [...this.waiters]) this.settle(w, () => w.reject(new HumanCheckError(reason)));
  }
  private arm(w: Waiter) {
    if (w.timer) return;
    w.startedAt = this.now();
    w.timer = setTimeout(
      () => this.settle(w, () => w.reject(new HumanCheckError("timeout"))),
      w.remaining,
    );
  }
  private pause(w: Waiter) {
    if (!w.timer) return;
    clearTimeout(w.timer);
    w.timer = null;
    w.remaining = Math.max(0, w.remaining - (this.now() - w.startedAt));
  }
  private settle(w: Waiter, done: () => void) {
    if (!this.waiters.has(w)) return;
    this.waiters.delete(w);
    if (w.timer) clearTimeout(w.timer);
    w.timer = null;
    w.cleanup();
    done();
  }
}

/** The part of a HumanCheck a form's request needs. */
export interface TokenSource {
  awaitToken(signal?: AbortSignal): Promise<string>;
  fresh(): void;
}

/** A press's request: what it answered, or why there was no token to send it with. */
export type Sent<R> = { sent: true; value: R } | { sent: false; failure: HumanCheckFailure | null };

/**
 * One press of a form whose request Supabase Auth may check: a token from `check` (none while the
 * check is off: `send(undefined)` at once, exactly today's request), then `send(token)`, then
 * `fresh()` whatever the answer, so no token is ever sent twice. `onWaiting(true)` runs only when
 * there was no token yet (the button says "Checking…"). `failure` is null when the form went away.
 */
export async function sendWithToken<R>(
  check: TokenSource | null,
  send: (token: string | undefined) => Promise<R>,
  onWaiting?: (waiting: boolean) => void,
): Promise<Sent<R>> {
  if (!check) return { sent: true, value: await send(undefined) };
  // A token already held resolves within this task, before the timer fires, so "Checking…" only
  // shows when there is something to wait for.
  let waiting = false;
  const timer = setTimeout(() => {
    waiting = true;
    onWaiting?.(true);
  }, 0);
  let token: string;
  try {
    token = await check.awaitToken();
  } catch (err) {
    const reason = err instanceof HumanCheckError ? err.reason : "error";
    return { sent: false, failure: reason === "aborted" ? null : reason };
  } finally {
    clearTimeout(timer);
    if (waiting) onWaiting?.(false);
  }
  try {
    return { sent: true, value: await send(token) };
  } finally {
    check.fresh();
  }
}

/**
 * One check per form (login / signup / reset). `source` is null while the check is off. The widget
 * follows the auth pages, which are dark, and speaks English (the Swahili copy is drafts only).
 */
export function useHumanCheck(action: HumanAction, siteKey: string = TURNSTILE_SITE_KEY) {
  const on = humanCheckOn(siteKey);
  const [check] = useState(() => new HumanCheck());
  const snap = useSyncExternalStore(check.subscribe, check.getSnapshot, check.getSnapshot);
  useEffect(() => () => check.dispose(), [check]);

  const source: TokenSource | null = on
    ? {
        // A press after a failed check starts it over (a blocked script is loaded again).
        awaitToken: (signal) => {
          if (
            check.status === "error" ||
            check.status === "blocked" ||
            check.status === "unsupported"
          ) {
            check.retry();
          }
          return check.awaitToken(signal);
        },
        fresh: () => check.fresh(),
      }
    : null;

  return {
    on,
    check,
    source,
    status: snap.status,
    hasToken: snap.hasToken,
    widgetKey: `${action}-${snap.generation}`,
    widgetProps: {
      siteKey,
      action,
      appearance: "interaction-only" as const,
      theme: "dark" as const,
      language: "en",
      onToken: check.onToken,
      onWidget: check.onWidget,
      onExpired: check.onExpired,
      onError: check.onError,
      onTimeout: check.onTimeout,
      onBeforeInteractive: check.onBeforeInteractive,
      onAfterInteractive: check.onAfterInteractive,
      onUnsupported: check.onUnsupported,
      onLoadError: check.onLoadError,
    },
  };
}

export type HumanCheckHandle = ReturnType<typeof useHumanCheck>;
