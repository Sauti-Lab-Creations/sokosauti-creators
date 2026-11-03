// What a failed auth call means for the page (creators-social SPEC §4.4). Supabase's and the server's
// own English never reach the page: each failure becomes a key whose words live in ./copy.ts. Every
// credential failure is one key, so nothing says whether an account exists (MAP 4.2 #7).

type Shape = { message?: unknown; status?: unknown; code?: unknown; name?: unknown };

function read(e: unknown) {
  const o = (e && typeof e === "object" ? e : {}) as Shape;
  return {
    message: typeof o.message === "string" ? o.message : typeof e === "string" ? e : "",
    status: typeof o.status === "number" ? o.status : undefined,
    code: typeof o.code === "string" ? o.code : undefined,
  };
}

/** The request never reached the server: offline, DNS, a dropped connection (Supabase: status 0). */
export function isNetworkError(e: unknown): boolean {
  const { message, status } = read(e);
  if (status === 0) return true;
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(
    message,
  );
}

/**
 * Sign-in (`unifiedSignIn`, then `setSession` or `verifyOtp`). "suspended" and "brandTaken" come
 * only from the brand path after SokoSauti has accepted the brand's password, so they say nothing
 * to anyone who doesn't know it (a suspended creator's sign-in is refused as "creds").
 */
export type SignInProblem =
  | "creds"
  | "rate"
  | "network"
  | "suspended"
  | "brandTaken"
  | "internal"
  | "human";

export function signInProblem(e: unknown): SignInProblem {
  const { message, status, code } = read(e);
  // unifiedSignIn's refusals carry a code (UserFacingError); the words below are the fallback.
  if (code === "credentials") return "creds";
  if (code === "rate_limited") return "rate";
  if (code === "suspended") return "suspended";
  if (code === "brand_taken") return "brandTaken";
  // Supabase Auth refused the human check (unifiedSignIn's "human_check"): never "wrong password".
  if (code === "human_check" || code === "captcha_failed") return "human";
  // Brand sign-in when SokoSauti didn't answer or failed (5xx): our outage, never "wrong password".
  if (code === "unavailable") return "internal";
  // A wrong password and an unknown name (creator or brand) end in the same words on the server.
  if (/incorrect username or password/i.test(message)) return "creds";
  if (status === 429 || /too many attempts/i.test(message)) return "rate";
  if (/this account is suspended/i.test(message)) return "suspended";
  if (/brand username is already used/i.test(message)) return "brandTaken";
  if (isNetworkError(e)) return "network";
  return "internal";
}

/**
 * Sign-up (`supabase.auth.signUp`). "exists" shows the normal Check your email result, never words
 * that say the address has an account.
 */
export type SignUpProblem = "exists" | "weak" | "limit" | "email" | "human" | "failed";

export function signUpProblem(e: unknown): SignUpProblem {
  const { message, status, code } = read(e);
  // Supabase Auth refused the human check (missing, spent or invalid token).
  if (code === "captcha_failed") return "human";
  if (
    code === "user_already_exists" ||
    code === "email_exists" ||
    /already (been )?registered|already exists/i.test(message)
  ) {
    return "exists";
  }
  if (code === "weak_password" || /password should|password is too weak/i.test(message)) {
    return "weak";
  }
  if (
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    status === 429
  ) {
    return "limit";
  }
  if (code === "email_address_invalid" || /invalid.*email|email.*invalid/i.test(message)) {
    return "email";
  }
  return "failed";
}

/**
 * Forgot password (`resetPasswordForEmail`). Supabase answers the same for an unknown address, so
 * only a request that never arrived, or one whose human check was refused (no email went), is shown;
 * anything else shows the neutral "If an account uses…".
 */
export function forgotProblem(e: unknown): "network" | "human" | null {
  if (read(e).code === "captcha_failed") return "human";
  return isNetworkError(e) ? "network" : null;
}

/** Saving a new password on /reset-password (`updateUser`). */
export type ResetProblem = "weak" | "same" | "expired" | "network" | "internal";

export function resetProblem(e: unknown): ResetProblem {
  const { message, status, code } = read(e);
  // "New password should be different…" also says "password should": test it first.
  if (code === "same_password" || /different from the old password/i.test(message)) return "same";
  if (code === "weak_password" || /password should|password is too weak/i.test(message)) {
    return "weak";
  }
  if (
    code === "session_not_found" ||
    code === "session_expired" ||
    /auth session missing|session not found|session expired/i.test(message) ||
    status === 401 ||
    status === 403
  ) {
    return "expired";
  }
  if (isNetworkError(e)) return "network";
  return "internal";
}
