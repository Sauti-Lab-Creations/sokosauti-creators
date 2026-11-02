// Router state between the auth pages (creators-social SPEC §4.4): /reset-password's "Send a new
// link" opens /auth?mode=signin on Forgot password through the history entry's state, so the URL's
// modes stay what they were (`mode` is signin or signup, Forgot is in-page).
export {};

declare module "@tanstack/history" {
  interface HistoryState {
    /** Open /auth on Forgot password. */
    authForgot?: boolean;
  }
}
