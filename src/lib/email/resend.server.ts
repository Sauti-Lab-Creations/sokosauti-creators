// Server-only: sends one app email through SokoSauti's Resend account.
const RESEND_EMAILS_URL = "https://api.resend.com/emails";
const MAX_ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 3_000;
// The whole send, retries included: SokoSauti's booking push waits 8 s for our reply.
const BUDGET_MS = 6_000;
const MIN_ATTEMPT_MS = 1_000;
// A spent quota does not come back within the budget.
const QUOTA_ERRORS = new Set(["daily_quota_exceeded", "monthly_quota_exceeded"]);

/** RESEND_API_KEY without pasted quotes, a "Bearer " prefix or whitespace. */
export function resendApiKey(): string | undefined {
  // Secrets must be read with literal keys: a dynamic lookup is empty on the worker.
  const raw = process.env["RESEND_API_KEY"];
  const key = raw
    ?.trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/^Bearer\b\s*/i, "")
    .trim();
  return key || undefined;
}

export interface ResendEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** `code` is http_<status>, timeout or network; `name` is Resend's error type. Neither carries recipient data. */
export type ResendSendResult =
  | { ok: true; id?: string }
  | { ok: false; code: string; name?: string };

/**
 * Retries a 429 (not a spent quota), a 5xx, a timeout or a network error up to
 * twice, within BUDGET_MS, with the same body and Idempotency-Key: Resend
 * answers a repeated key from its first result for 24 hours, so a retry never
 * sends twice. A booking email's claim is kept on failure, so nothing else
 * retries it.
 */
export async function sendViaResend(
  apiKey: string,
  email: ResendEmail,
  idempotencyKey: string,
): Promise<ResendSendResult> {
  const body = JSON.stringify({ ...email, to: [email.to] });
  const deadline = Date.now() + BUDGET_MS;
  for (let attempt = 1; ; attempt++) {
    const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, deadline - Date.now());
    const sent = await attemptSend(apiKey, body, idempotencyKey, timeoutMs);
    const waitMs = Math.max(sent.retryAfterMs, 250 * 2 ** attempt + Math.random() * 100);
    if (
      !sent.retry ||
      attempt === MAX_ATTEMPTS ||
      Date.now() + waitMs + MIN_ATTEMPT_MS > deadline
    ) {
      return sent.result;
    }
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}

async function attemptSend(
  apiKey: string,
  body: string,
  idempotencyKey: string,
  timeoutMs: number,
): Promise<{ result: ResendSendResult; retry: boolean; retryAfterMs: number }> {
  let res: Response;
  try {
    res = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "SokoSauti-Creators/1.0 (+https://creators.sokosauti.com)",
        "Idempotency-Key": idempotencyKey,
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error && typeof error === "object" && "name" in error ? error.name : "";
    const code = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network";
    return { result: { ok: false, code }, retry: true, retryAfterMs: 0 };
  }
  let parsed: { id?: unknown; name?: unknown } = {};
  try {
    parsed = JSON.parse(await res.text()) ?? {};
  } catch {
    /* body is optional */
  }
  if (res.ok) {
    const result =
      typeof parsed.id === "string" ? { ok: true as const, id: parsed.id } : { ok: true as const };
    return { result, retry: false, retryAfterMs: 0 };
  }
  // Resend's message can quote the recipient; its error type cannot.
  const name =
    typeof parsed.name === "string" && /^[a-z_]{1,64}$/.test(parsed.name) ? parsed.name : undefined;
  const code = `http_${res.status}`;
  const retryAfter = Number(res.headers.get("retry-after") ?? "");
  return {
    result: name ? { ok: false, code, name } : { ok: false, code },
    retry: res.status >= 500 || (res.status === 429 && !QUOTA_ERRORS.has(name ?? "")),
    retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0,
  };
}
