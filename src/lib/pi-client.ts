// Pi Network browser SDK helpers.
// Docs: https://pi-apps.github.io/pi-sdk-docs/quick-start/genai/Authentication
//       https://pi-apps.github.io/pi-sdk-docs/quick-start/genai/Payments

type PiPaymentData = {
  amount: number;
  memo: string;
  metadata: Record<string, unknown>;
};

type PiPaymentCallbacks = {
  onReadyForServerApproval: (paymentId: string) => void;
  onReadyForServerCompletion: (paymentId: string, txid: string) => void;
  onCancel: (paymentId: string) => void;
  onError: (error: Error, payment?: unknown) => void;
};

declare global {
  interface Window {
    Pi?: {
      init: (opts: { version: string; sandbox?: boolean }) => unknown;
      authenticate: (
        scopes: string[],
        onIncompletePaymentFound: (payment: { identifier: string; transaction?: { txid: string | null } | null }) => void,
      ) => Promise<{
        accessToken: string;
        user: { uid: string; username: string };
      }>;
      createPayment: (
        payment: PiPaymentData,
        callbacks: PiPaymentCallbacks,
      ) => Promise<unknown>;
    };
  }
}

export function isPiBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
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

// Handler used when Pi surfaces an incomplete payment (both during auth and
// during createPayment). It hands the txid back to our backend to finish the
// payment so we never silently drop one.
type IncompleteHandler = (payment: {
  identifier: string;
  transaction?: { txid: string | null } | null;
}) => void;

let incompleteHandler: IncompleteHandler = () => {};
export function setIncompletePaymentHandler(fn: IncompleteHandler) {
  incompleteHandler = fn;
}

export function initPi(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const Pi = await waitForPi();
    await Promise.resolve(Pi.init({ version: "2.0", sandbox: true }));
  })();
  return initPromise;
}

export async function authenticateWithPi(): Promise<{
  accessToken: string;
  user: { uid: string; username: string };
}> {
  await initPi();
  const Pi = await waitForPi();
  // `payments` so createPayment works after auth, `roles` so we can read the
  // user's Pi Community roles (e.g. Moderator).
  return Pi.authenticate(["username", "payments", "roles"], (payment) => {
    try {
      incompleteHandler(payment);
    } catch (e) {
      console.error("[pi] incomplete-payment handler failed", e);
    }
  });
}

export async function createPiPayment(
  data: PiPaymentData,
  callbacks: PiPaymentCallbacks,
): Promise<void> {
  await initPi();
  const Pi = await waitForPi();
  await Pi.createPayment(data, callbacks);
}
