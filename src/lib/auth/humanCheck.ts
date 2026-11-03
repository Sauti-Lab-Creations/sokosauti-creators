// The human check on /auth (sign-in, sign-up step 2, forgot password): its public site key, which is
// also its switch, and how a token rides on an auth call. Supabase Auth's CAPTCHA setting checks the
// token itself (`options.captchaToken`), so this app never needs the widget's secret. With the
// setting off, Supabase ignores a token, so the code can ship before the owner turns it on.
// Order, owner steps and merge notes: auth-hardening BUILD-NOTES-creators.md.

/**
 * Public site key of the human-check widget (safe in the browser; SokoSauti keeps its own in
 * src/components/auth/TurnstileWidget.tsx). Empty: no widget is drawn, nothing waits for a token and
 * every auth call is exactly as it was. Set it only once the widget allows this app's hostnames.
 */
export const TURNSTILE_SITE_KEY: string = "";

/** The switch: the check runs once a site key is set. */
export function humanCheckOn(siteKey: string): boolean {
  return siteKey.trim() !== "";
}

/**
 * `options` with the token added as `captchaToken` (supabase-js sends it as
 * `gotrue_meta_security.captcha_token`), or `options` itself when there is no token: with the check
 * off every call keeps today's exact arguments.
 */
export function withCaptcha<T extends object>(
  options: T,
  token: string | undefined,
): T | (T & { captchaToken: string }) {
  return token ? { ...options, captchaToken: token } : options;
}

/** A Turnstile token is at most 2,048 characters (Cloudflare's server-side validation docs). */
export const CAPTCHA_TOKEN_MAX = 2048;

/** Supabase Auth refused the request's human check (a missing, spent, expired or invalid token). */
export function isCaptchaRefusal(error: unknown): boolean {
  return (
    !!error && typeof error === "object" && (error as { code?: unknown }).code === "captcha_failed"
  );
}

/** What a person reads when Supabase Auth refused the human check (server code `human_check`). */
export const HUMAN_CHECK_REFUSED = "Check that you're human, then try again.";
