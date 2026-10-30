// When an upload may run (spec 5.5). A failed request is the truth: `online` and `offline` events
// are only hints. The decisions are pure; `browserNetEnv` wires them to `navigator.connection`,
// the page's visibility and a small authenticated probe.

/** While waiting for a network, a probe is sent this often (only while the page is visible). */
export const PROBE_EVERY_MS = 15_000;

/**
 * A video at least this big on mobile data or Save-Data shows the data line (S5-j): 50 MB as the
 * app shows sizes (1 MB = 1,000,000 bytes).
 */
export const DATA_LINE_BYTES = 50_000_000;

/** What `navigator.connection` reports, where Chrome has it. */
export type ConnectionInfo = { type?: string; saveData?: boolean };

/** On mobile data now. */
export function isCellular(type: string | undefined): boolean {
  return type === "cellular";
}

/** Wi-Fi only is offered only where the phone says what it is connected to (5.5). */
export function wifiOnlyOffered(type: string | undefined): boolean {
  return typeof type === "string" && type !== "";
}

/** A Wi-Fi only job waits while the phone is on mobile data. */
export function mustWaitForWifi(wifiOnly: boolean, type: string | undefined): boolean {
  return wifiOnly && isCellular(type);
}

/** Carousel photos upload one at a time on mobile data (or unknown), two at a time on Wi-Fi (5.4). */
export function concurrencyFor(type: string | undefined): 1 | 2 {
  return type === "wifi" || type === "ethernet" ? 2 : 1;
}

/** The composer's data line: a video of 50 MB or more on mobile data or with Save-Data on (S5-j). */
export function showDataLine(bytes: number, conn: ConnectionInfo): boolean {
  return bytes >= DATA_LINE_BYTES && (isCellular(conn.type) || !!conn.saveData);
}

/** The network as the upload manager sees it. Browser pieces stay behind this for tests. */
export interface NetEnv {
  /** navigator.onLine: only a hint. */
  online(): boolean;
  /** navigator.connection.type ("cellular", "wifi", ...), or undefined when unknown. */
  connectionType(): string | undefined;
  /** Resolves when a connection may be back: `online`, the page visible again, or a probe answered. */
  waitForNetwork(signal: AbortSignal): Promise<void>;
  /** Resolves when the phone is off mobile data. */
  waitForWifi(signal: AbortSignal): Promise<void>;
  /** Resolves when a paused job may try again by itself: `online`, or the page visible again. */
  waitForWake(signal: AbortSignal): Promise<void>;
  /** Calls `cb` when the connection type changes; returns the unsubscribe. */
  onConnectionChange(cb: () => void): () => void;
}

type NetworkInformationLike = EventTarget & { type?: string; saveData?: boolean };

/** navigator.connection where the browser has it. */
export function connection(): NetworkInformationLike | null {
  if (typeof navigator === "undefined") return null;
  const c = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  return c ?? null;
}

/** The current connection, for the composer's data line and the tray's Wi-Fi switch. */
export function readConnection(): ConnectionInfo {
  const c = connection();
  return { type: c?.type, saveData: c?.saveData };
}

function aborted(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

/**
 * Waits until `setup` calls its `done` (it returns the clean-ups for what it listened to), or
 * rejects with an AbortError when `signal` aborts.
 */
function waitFor(
  signal: AbortSignal,
  setup: (done: () => void) => Array<() => void>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(aborted());
    let cleanups: Array<() => void> = [];
    const finish = (err?: DOMException) => {
      cleanups.forEach((c) => c());
      cleanups = [];
      signal.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve();
    };
    const onAbort = () => finish(aborted());
    signal.addEventListener("abort", onAbort);
    cleanups = setup(() => finish());
  });
}

function listen(target: EventTarget, type: string, cb: () => void): () => void {
  target.addEventListener(type, cb);
  return () => target.removeEventListener(type, cb);
}

/**
 * The real network environment. `probe` is a small authenticated GET that resolves when the
 * server answered (any answer) and rejects when no answer came.
 */
export function browserNetEnv(probe: () => Promise<void>): NetEnv {
  const visible = () => typeof document === "undefined" || document.visibilityState === "visible";
  return {
    online: () => (typeof navigator === "undefined" ? true : navigator.onLine !== false),
    connectionType: () => connection()?.type,
    waitForNetwork(signal) {
      return waitFor(signal, (done) => {
        const onVisible = () => {
          if (visible()) done();
        };
        let busy = false;
        const timer = setInterval(() => {
          if (!visible() || busy) return;
          busy = true;
          probe().then(done, () => {
            busy = false;
          });
        }, PROBE_EVERY_MS);
        return [
          listen(window, "online", done),
          listen(document, "visibilitychange", onVisible),
          () => clearInterval(timer),
        ];
      });
    },
    waitForWifi(signal) {
      return waitFor(signal, (done) => {
        const c = connection();
        if (!c || !isCellular(c.type)) {
          queueMicrotask(done);
          return [];
        }
        return [
          listen(c, "change", () => {
            if (!isCellular(c.type)) done();
          }),
        ];
      });
    },
    waitForWake(signal) {
      return waitFor(signal, (done) => {
        const onVisible = () => {
          if (visible()) done();
        };
        return [listen(window, "online", done), listen(document, "visibilitychange", onVisible)];
      });
    },
    onConnectionChange(cb) {
      const c = connection();
      return c ? listen(c, "change", cb) : () => {};
    },
  };
}
