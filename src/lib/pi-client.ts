// Pi Network browser SDK helpers.
// Docs: https://pi-apps.github.io/pi-sdk-docs/quick-start/genai/Authentication

declare global {
  interface Window {
    Pi?: {
      init: (opts: { version: string; sandbox?: boolean }) => unknown;
      authenticate: (
        scopes: string[],
        onIncompletePaymentFound: (payment: unknown) => void,
      ) => Promise<{
        accessToken: string;
        user: { uid: string; username: string };
      }>;
    };
  }
}

export function isPiBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  // Pi Browser identifies itself in the UA string.
  return /PiBrowser/i.test(ua);
}

let initPromise: Promise<void> | null = null;

function waitForPi(timeoutMs = 8000): Promise<NonNullable<Window["Pi"]>> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (typeof window !== "undefined" && window.Pi) return resolve(window.Pi);
      if (Date.now() - start > timeoutMs) return reject(new Error("Pi SDK failed to load"));
      setTimeout(tick, 100);
    };
    tick();
  });
}

export function initPi(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const Pi = await waitForPi();
    // Pi.init returns a Promise-like; await it fully before authenticate().
    await Promise.resolve(Pi.init({ version: "2.0" }));
  })();
  return initPromise;
}

export async function authenticateWithPi(): Promise<{
  accessToken: string;
  user: { uid: string; username: string };
}> {
  await initPi();
  const Pi = await waitForPi();
  return Pi.authenticate(["username"], () => {
    // No-op: this app doesn't process Pi payments.
  });
}
