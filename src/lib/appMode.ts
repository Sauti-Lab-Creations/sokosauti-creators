import { useSyncExternalStore } from "react";
import { APP_PURCHASES, APP_PURCHASES_ATTR, type AppPurchases } from "@/lib/appPurchases";

/**
 * Android app mode for SokoSauti Creators. The creators Android app is a
 * Trusted Web Activity that opens `/auth?source=android` in Chrome. App mode
 * keeps the app's shell (the allowlist below, the status bar, the back
 * stack, same-site links kept in the app tab). Whether the app also sells
 * Premium and signs people up is a separate switch, `APP_PURCHASES` in
 * src/lib/appPurchases.ts: today ("web_checkout") the app works exactly like
 * the web, Paystack checkout and sign-up included; under "play_billing"
 * nothing buys in the app and sign-up is a button that opens the web in the
 * phone's browser. A port of the business app's mode (its src/lib/app-mode.ts).
 *
 * Detection (first match wins):
 * 1. sessionStorage `sokosauti.app-mode`: "android" → on, "web" → off.
 * 2. A `source` URL parameter: on only for `android` (`pwa`, `web` → off).
 * 3. No `source`: on when the referrer is exactly
 *    `android-app://com.sokosauti.creators`, the creators Android app's package.
 *
 * The flag is kept in this tab's sessionStorage only, never in localStorage
 * or a cookie: the TWA shares those with the user's normal Chrome tabs, and
 * the website must keep full behaviour there. A pre-paint script in the root
 * head (`appModeScript`) sets `<html data-app-mode="android">` and
 * `data-app-purchases` (the switch's value); React reads the first
 * (`useAppMode`, server snapshot false).
 */

export const APP_MODE_KEY = "sokosauti.app-mode";
export const APP_REFERRER = /^android-app:\/\/com\.sokosauti\.creators(\/|$)/;
/**
 * Pages the app may show: the home feed and the creators pages. Anything else
 * goes to the home feed in app mode. Every page a purchase, sign-up or
 * payment return needs is here: /auth, /~oauth (Google) and / (its return and
 * the email-confirm link), /reset-password, /billing (Paystack's callback and
 * cancel return), /settings and /account (the way in to Premium). /reels is the Reels tab, and
 * /videos stays so its redirect to /reels isn't sent home first.
 */
export const APP_PATHS =
  /^\/(?:$|(?:auth|reset-password|account|settings|billing|collaborations|chat|reels|videos|search|c|privacy|terms|unsubscribe|delete-account|child-safety|admin|~oauth|\.lovable)(?:\/|$))/;
export const APP_HOME = "/";

export function detectAppMode(i: {
  search: string;
  referrer: string;
  stored: string | null;
}): boolean {
  if (i.stored === "android") return true;
  if (i.stored === "web") return false;
  const source = new URLSearchParams(i.search).get("source");
  if (source !== null) return source === "android";
  return APP_REFERRER.test(i.referrer);
}

/**
 * Pre-paint script (root head), built from the same constants; tests check
 * it agrees with `detectAppMode`.
 * Web branch: no stored "android" and `source=web` → store "web", strip
 * `source` from the URL (replaceState), stop. App branch: store "android",
 * set `data-app-mode` and `data-app-purchases` (the `APP_PURCHASES` switch,
 * which styles.css reads to hide sign-up markup before hydration under
 * "play_billing"), and send pages outside `APP_PATHS` to the home feed
 * (keeping the hash, which can carry sign-in tokens).
 */
export function buildAppModeScript(purchases: AppPurchases): string {
  return `(function(){try{var k=${JSON.stringify(APP_MODE_KEY)},s=null;try{s=sessionStorage.getItem(k)}catch(e){}var p=new URLSearchParams(location.search),q=p.get("source");if(s!=="android"&&q==="web"){try{sessionStorage.setItem(k,"web")}catch(e){}p.delete("source");var r=p.toString();try{history.replaceState(history.state,"",location.pathname+(r?"?"+r:"")+location.hash)}catch(e){}return}var on=s==="android"||(s!=="web"&&(q!==null?q==="android":/${APP_REFERRER.source}/.test(document.referrer)));if(!on)return;try{sessionStorage.setItem(k,"android")}catch(e){}var d=document.documentElement;d.setAttribute("data-app-mode","android");d.setAttribute(${JSON.stringify(APP_PURCHASES_ATTR)},${JSON.stringify(purchases)});if(!/${APP_PATHS.source}/.test(location.pathname))location.replace(${JSON.stringify(APP_HOME)}+location.hash)}catch(e){}})();`;
}

/** The script the root head runs, for the switch's current position. */
export const appModeScript = buildAppModeScript(APP_PURCHASES);

const read = () => document.documentElement.getAttribute("data-app-mode") === "android";
const subscribe = () => () => {};

/** React: false during SSR and the hydration pass, then the real value. */
export function useAppMode(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

/** Non-React code (effects, handlers). */
export function isAppMode(): boolean {
  try {
    return typeof document !== "undefined" && read();
  } catch {
    return false;
  }
}

// Module fallback for code that runs without the root head script (the Vite
// harness, tests, HMR): detect once, persist and set the attribute. It never
// redirects and never rewrites the URL.
if (typeof window !== "undefined" && typeof document !== "undefined") {
  try {
    const root = document.documentElement;
    if (!root.hasAttribute("data-app-mode")) {
      let stored: string | null = null;
      try {
        stored = sessionStorage.getItem(APP_MODE_KEY);
      } catch {
        /* storage blocked */
      }
      const on = detectAppMode({
        search: location.search,
        referrer: document.referrer,
        stored,
      });
      if (on) {
        try {
          sessionStorage.setItem(APP_MODE_KEY, "android");
        } catch {
          /* storage blocked: app mode lasts for this document */
        }
        root.setAttribute("data-app-mode", "android");
        root.setAttribute(APP_PURCHASES_ATTR, APP_PURCHASES);
      }
    }
  } catch {
    /* not a real browser */
  }
}

/** Where an app-mode visit to `pathname` must go instead, or null. */
export function appModeRedirect(pathname: string): string | null {
  return APP_PATHS.test(pathname) ? null : APP_HOME;
}

/** The creators site: the only host the in-app same-site guard keeps in the app. */
const SITE_HOSTS = new Set(["creators.sokosauti.com"]);

/**
 * The app's same-site link guard (AppModeRoot): the path a clicked link must
 * load on the current origin instead, or null to leave the click alone. A
 * new tab (target=_blank) starts with fresh sessionStorage; it would show the
 * full website, so such links stay in the app tab, where app mode and the
 * allowlist redirect still apply. A new-tab link that carries
 * `source=android` (newTabHref) opens in app mode by itself, so it is left
 * alone: the app tab, and a post being made in it, stay as they are.
 */
export function sameSiteRewrite({
  href,
  target,
  here,
}: {
  href: string;
  target: string | null;
  here: string;
}): string | null {
  let base: URL;
  let url: URL;
  try {
    base = new URL(here);
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const sameSite = SITE_HOSTS.has(url.hostname) || url.host === base.host;
  if (!sameSite) return null;
  const blank = (target ?? "").toLowerCase() === "_blank";
  if (!blank && url.host === base.host) return null;
  if (blank && url.searchParams.get("source") === "android") return null;
  return url.pathname + url.search + url.hash;
}

/**
 * The href of a same-site page opened in a new tab over the app (target=_blank), such as the
 * guidelines from the create flow, so the app tab is never unloaded. In app mode it carries
 * `source=android`: the new tab detects app mode itself (the app's allowlist and purchase
 * switch), and the link guard leaves it alone. On the web it is the plain path.
 */
export function newTabHref(path: string, appMode: boolean): string {
  if (!appMode) return path;
  return `${path}${path.includes("?") ? "&" : "?"}source=android`;
}

// ---------------------------------------------------------------------------
// Opening the web in the phone's browser. Used only while APP_PURCHASES is
// "play_billing" (sign-up then opens on the web); today nothing links out.
// ---------------------------------------------------------------------------

/** The TWA host (the Trusted Web Activity's start origin). */
export const WEB_ORIGIN = "https://creators.sokosauti.com";
/** The browser the intent names, so the TWA's App Link never claims it. */
export const BROWSER_PACKAGE = "com.android.chrome";

/**
 * The only pages the app may open in the browser under "play_billing". Plans,
 * renewals and checkout are deliberately absent (Google Play payments policy:
 * an app on Play Billing may not steer to another way to pay). A new target
 * needs an owner decision.
 */
export type LinkOut = { kind: "signup" };

export function linkOutPath(t: LinkOut): string {
  switch (t.kind) {
    case "signup":
      return "/auth?mode=signup";
  }
}

/** The https URL a link-out opens, always tagged `source=web`. */
export function webUrl(t: LinkOut): string {
  const path = linkOutPath(t);
  return `${WEB_ORIGIN}${path}${path.includes("?") ? "&" : "?"}source=web`;
}

/** The same URL without `source=web`, as shown to people (no scheme). */
export function displayUrl(t: LinkOut): string {
  return `${WEB_ORIGIN}${linkOutPath(t)}`.replace(/^https:\/\//, "");
}

/**
 * A Chrome intent URL that names the browser package, so Android hands the
 * page to Chrome and not back to the app. Must be the href of a link the
 * user taps (Chrome only launches intents from a user gesture).
 */
export function openOnWebHref(t: LinkOut): string {
  const https = webUrl(t);
  return `intent://${https.slice("https://".length)}#Intent;scheme=https;package=${BROWSER_PACKAGE};S.browser_fallback_url=${encodeURIComponent(https)};end`;
}

/** The link-out a `?source=web` URL loaded in the app stands for, or null. */
export function parseLinkOut(pathname: string, search: string): LinkOut | null {
  const p = new URLSearchParams(search);
  if (p.get("source") !== "web") return null;
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/auth" && p.get("mode") === "signup") return { kind: "signup" };
  return null;
}

// Hand-off sheet store: the copy-link sheet shows when the browser didn't
// open (a timer after the tap fires while the page is still visible) or
// when the intent's fallback loaded the page in place.
let handoff: LinkOut | null = null;
const handoffListeners = new Set<() => void>();

export function requestWebHandoff(t: LinkOut | null) {
  handoff = t;
  handoffListeners.forEach((l) => l());
}

export function currentWebHandoff(): LinkOut | null {
  return handoff;
}

export function subscribeWebHandoff(listener: () => void) {
  handoffListeners.add(listener);
  return () => {
    handoffListeners.delete(listener);
  };
}

export const HANDOFF_TIMEOUT_MS = 2500;

/**
 * After a link-out tap: if the page is still visible 2.5 s later, the
 * browser didn't open, so show the copy-link sheet.
 */
export function watchHandoff(t: LinkOut) {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", cleanup);
    window.removeEventListener("blur", cleanup);
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") cleanup();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", cleanup);
  window.addEventListener("blur", cleanup);
  timer = setTimeout(() => {
    const visible = document.visibilityState !== "hidden";
    cleanup();
    if (visible) requestWebHandoff(t);
  }, HANDOFF_TIMEOUT_MS);
}
