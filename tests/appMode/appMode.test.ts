import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_MODE_KEY,
  APP_PATHS,
  appModeRedirect,
  appModeScript,
  buildAppModeScript,
  detectAppMode,
  displayUrl,
  newTabHref,
  openOnWebHref,
  parseLinkOut,
  sameSiteRewrite,
  webUrl,
} from "../../src/lib/appMode";
import { APP_PURCHASES } from "../../src/lib/appPurchases";

// Android app mode (src/lib/appMode.ts): detection, the pre-paint script, the
// allowlist redirect, the browser link-out and the same-site guard. No DOM
// here: the script runs against stubbed globals.

const APP_REFERRER = "android-app://com.sokosauti.creators/";

afterEach(() => {
  vi.unstubAllGlobals();
});

type Case = {
  name: string;
  search: string;
  referrer: string;
  stored: string | null;
  expected: boolean;
};

const MATRIX: Case[] = [
  {
    name: "?source=android",
    search: "?source=android",
    referrer: "",
    stored: null,
    expected: true,
  },
  {
    name: "app referrer, no source",
    search: "",
    referrer: APP_REFERRER,
    stored: null,
    expected: true,
  },
  {
    name: "app referrer without a slash",
    search: "",
    referrer: "android-app://com.sokosauti.creators",
    stored: null,
    expected: true,
  },
  {
    name: "business app referrer (sokosauti.com) is not the creators app",
    search: "",
    referrer: "android-app://sokosauti.com/",
    stored: null,
    expected: false,
  },
  {
    name: "Gmail referrer",
    search: "",
    referrer: "android-app://com.google.android.gm/",
    stored: null,
    expected: false,
  },
  {
    name: "look-alike package",
    search: "",
    referrer: "android-app://com.sokosauti.creators.evil/",
    stored: null,
    expected: false,
  },
  {
    name: "WebAPK referrer",
    search: "",
    referrer: "android-app://org.chromium.webapk.a1b2c3/",
    stored: null,
    expected: false,
  },
  {
    name: "PWA with the app referrer",
    search: "?source=pwa",
    referrer: APP_REFERRER,
    stored: null,
    expected: false,
  },
  {
    name: "browser tab: source=web, app referrer, empty storage",
    search: "?mode=signup&source=web",
    referrer: APP_REFERRER,
    stored: null,
    expected: false,
  },
  {
    name: "fallback in the TWA: stored android + source=web",
    search: "?source=web",
    referrer: "",
    stored: "android",
    expected: true,
  },
  {
    name: "reload of the browser tab: stored web + app referrer",
    search: "",
    referrer: APP_REFERRER,
    stored: "web",
    expected: false,
  },
  {
    name: "empty source",
    search: "?source=",
    referrer: APP_REFERRER,
    stored: null,
    expected: false,
  },
  { name: "nothing", search: "", referrer: "", stored: null, expected: false },
];

describe("detectAppMode", () => {
  for (const c of MATRIX) {
    it(`${c.name} → ${c.expected}`, () => {
      expect(detectAppMode({ search: c.search, referrer: c.referrer, stored: c.stored })).toBe(
        c.expected,
      );
    });
  }
});

/** Runs the head script against fake browser globals. */
function runScript({
  pathname = "/auth",
  search = "",
  hash = "",
  referrer = "",
  stored = null as string | null,
  storage = "ok" as "ok" | "throws",
  script = appModeScript,
} = {}) {
  const store = new Map<string, string>(stored === null ? [] : [[APP_MODE_KEY, stored]]);
  const attrs = new Map<string, string>();
  const replace = vi.fn();
  const replaceState = vi.fn();
  vi.stubGlobal("location", { pathname, search, hash, replace });
  vi.stubGlobal("history", { state: { k: 1 }, replaceState });
  vi.stubGlobal("document", {
    referrer,
    documentElement: {
      setAttribute: (name: string, value: string) => attrs.set(name, value),
    },
  });
  vi.stubGlobal(
    "sessionStorage",
    storage === "throws"
      ? {
          getItem: () => {
            throw new Error("blocked");
          },
          setItem: () => {
            throw new Error("blocked");
          },
        }
      : {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, String(v)),
        },
  );
  new Function(script)();
  return {
    on: attrs.get("data-app-mode") === "android",
    purchases: attrs.get("data-app-purchases") ?? null,
    stored: store.get(APP_MODE_KEY) ?? null,
    replace,
    replaceState,
  };
}

describe("appModeScript (root head, before paint)", () => {
  it("agrees with detectAppMode on every case", () => {
    for (const c of MATRIX) {
      const r = runScript({ search: c.search, referrer: c.referrer, stored: c.stored });
      expect(r.on, c.name).toBe(c.expected);
    }
  });

  it("stores the flag in sessionStorage and sets the attribute", () => {
    const r = runScript({ search: "?source=android" });
    expect(r.stored).toBe("android");
    expect(r.on).toBe(true);
    expect(r.replace).not.toHaveBeenCalled();
  });

  it("sets data-app-purchases to the switch's position in the app, and nothing on the web", () => {
    expect(runScript({ search: "?source=android" }).purchases).toBe(APP_PURCHASES);
    for (const purchases of ["web_checkout", "play_billing"] as const) {
      const script = buildAppModeScript(purchases);
      expect(runScript({ search: "?source=android", script }).purchases).toBe(purchases);
      expect(runScript({ stored: "android", script }).purchases).toBe(purchases);
      expect(runScript({ search: "", script }).purchases).toBeNull();
      expect(runScript({ search: "?source=web", script }).purchases).toBeNull();
    }
  });

  it("is the same script in both positions apart from that attribute's value", () => {
    expect(appModeScript).toBe(buildAppModeScript(APP_PURCHASES));
    expect(buildAppModeScript("play_billing").replace("play_billing", "web_checkout")).toBe(
      buildAppModeScript("web_checkout"),
    );
  });

  it("keeps app mode on a reload that lost the query and the referrer", () => {
    expect(runScript({ stored: "android" }).on).toBe(true);
  });

  it("sends pages the app doesn't show to the home feed, keeping the hash", () => {
    expect(
      runScript({ pathname: "/pricing", hash: "#tok", referrer: APP_REFERRER }).replace,
    ).toHaveBeenCalledWith("/#tok");
    expect(runScript({ pathname: "/dashboard", stored: "android" }).replace).toHaveBeenCalledWith(
      "/",
    );
  });

  it("leaves the creators pages the app shows where they are", () => {
    for (const pathname of [
      "/",
      "/auth",
      "/account",
      "/settings",
      "/billing",
      "/collaborations",
      "/chat/3f2c",
      "/c/someone",
      "/reels",
      // The old Videos tab: kept so its redirect to /reels isn't sent home first.
      "/videos",
      "/search",
      "/privacy",
      "/terms",
      "/delete-account",
      "/child-safety",
      "/reset-password",
    ]) {
      const r = runScript({ pathname, stored: "android" });
      expect(r.on, pathname).toBe(true);
      expect(r.replace, pathname).not.toHaveBeenCalled();
    }
  });

  it("does not treat a path that only starts with an allowed name as allowed", () => {
    for (const pathname of ["/cx", "/authority", "/billing-old"]) {
      expect(runScript({ pathname, stored: "android" }).replace, pathname).toHaveBeenCalledWith(
        "/",
      );
    }
  });

  it("sends the paths only Lovable's hosting answered to the home feed", () => {
    // Google sign-in went through /~oauth while Lovable hosted the app. It is Supabase's own
    // redirect now and comes back to "/". /.lovable was the platform's own path.
    for (const pathname of ["/~oauth", "/~oauth/initiate", "/~oauth/callback", "/.lovable"]) {
      expect(APP_PATHS.test(pathname), pathname).toBe(false);
      expect(runScript({ pathname, stored: "android" }).replace, pathname).toHaveBeenCalledWith(
        "/",
      );
    }
  });

  it("still sets the attribute when sessionStorage throws", () => {
    const r = runScript({ search: "?source=android", storage: "throws" });
    expect(r.on).toBe(true);
  });

  it("on the web (source=web) keeps the page and strips the parameter", () => {
    const r = runScript({ pathname: "/auth", search: "?mode=signup&source=web" });
    expect(r.on).toBe(false);
    expect(r.stored).toBe("web");
    expect(r.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/auth?mode=signup");
  });
});

describe("appModeRedirect", () => {
  it("sends pages outside the allowlist to the home feed", () => {
    expect(appModeRedirect("/pricing")).toBe("/");
    expect(appModeRedirect("/dashboard/sms")).toBe("/");
  });

  it("returns null for the pages the app shows", () => {
    expect(appModeRedirect("/")).toBeNull();
    expect(appModeRedirect("/c/someone")).toBeNull();
    expect(appModeRedirect("/auth")).toBeNull();
  });
});

// Every page a purchase, sign-up, onboarding or payment return passes through
// must stay in the app: otherwise the pre-paint script sends it to the home
// feed mid-payment (Paystack's callback and cancel URLs land on /billing).
describe("APP_PATHS keeps every sign-up and payment page in the app", () => {
  const PAGES = [
    "/auth", // sign-up, sign-in, forgot password
    "/", // Google's return (redirect_uri) and the email-confirm link (#tokens)
    "/reset-password",
    "/account", // after sign-in or sign-up; the Upgrade to Premium link
    "/settings", // the profile Premium needs, and the Premium card
    "/billing", // plans, checkout, Paystack's return (?checkout=success&reference=…)
    "/collaborations", // the Premium card for a Free account
    "/terms",
    "/privacy",
  ];

  it("lets each one load in app mode", () => {
    for (const pathname of PAGES) {
      expect(APP_PATHS.test(pathname), pathname).toBe(true);
      expect(appModeRedirect(pathname), pathname).toBeNull();
      expect(runScript({ pathname, stored: "android" }).replace, pathname).not.toHaveBeenCalled();
    }
  });

  it("keeps Paystack's return and cancel on /billing with their query and hash", () => {
    const r = runScript({
      pathname: "/billing",
      search: "?checkout=success&trxref=SSC-PREMIUM-1&reference=SSC-PREMIUM-1",
      stored: "android",
    });
    expect(r.on).toBe(true);
    expect(r.replace).not.toHaveBeenCalled();
    expect(
      runScript({ pathname: "/billing", search: "?checkout=cancelled", stored: "android" }).replace,
    ).not.toHaveBeenCalled();
    // The cancel URL carries the checkout's reference, which /billing verifies.
    expect(
      runScript({
        pathname: "/billing",
        search: "?checkout=cancelled&cancelled_ref=SSC-PREMIUM-MONTHLY-20261030-ABC",
        stored: "android",
      }).replace,
    ).not.toHaveBeenCalled();
  });
});

// Used only under APP_PURCHASES = "play_billing": sign-up then opens on the web.
describe("browser link-out (sign-up, under Play Billing)", () => {
  const signup = { kind: "signup" } as const;

  it("opens the web sign-up, tagged source=web", () => {
    expect(webUrl(signup)).toBe("https://creators.sokosauti.com/auth?mode=signup&source=web");
    expect(displayUrl(signup)).toBe("creators.sokosauti.com/auth?mode=signup");
  });

  it("is a Chrome intent with the web link as its fallback", () => {
    const href = openOnWebHref(signup);
    expect(
      href.startsWith("intent://creators.sokosauti.com/auth?mode=signup&source=web#Intent;"),
    ).toBe(true);
    expect(href).toContain("scheme=https;package=com.android.chrome;");
    expect(href).toContain(
      `S.browser_fallback_url=${encodeURIComponent("https://creators.sokosauti.com/auth?mode=signup&source=web")}`,
    );
    expect(href.endsWith(";end")).toBe(true);
  });

  it("recognises the handed-back sign-up page, and nothing else", () => {
    expect(parseLinkOut("/auth", "?mode=signup&source=web")).toEqual(signup);
    expect(parseLinkOut("/auth", "?mode=signup")).toBeNull();
    expect(parseLinkOut("/auth", "?mode=signin&source=web")).toBeNull();
    expect(parseLinkOut("/", "?source=web")).toBeNull();
  });
});

describe("sameSiteRewrite (in-app link guard)", () => {
  const here = "https://creators.sokosauti.com/account";

  it("leaves a normal same-tab link alone", () => {
    expect(
      sameSiteRewrite({ href: "https://creators.sokosauti.com/billing", target: null, here }),
    ).toBeNull();
  });

  it("keeps a new-tab link on the creators site inside the app tab", () => {
    expect(
      sameSiteRewrite({ href: "https://creators.sokosauti.com/privacy", target: "_blank", here }),
    ).toBe("/privacy");
  });

  it("leaves a new-tab link that opens in app mode itself alone (the app tab stays)", () => {
    const href = new URL(newTabHref("/child-safety", true), here).href;
    expect(href).toBe("https://creators.sokosauti.com/child-safety?source=android");
    expect(sameSiteRewrite({ href, target: "_blank", here })).toBeNull();
    expect(
      sameSiteRewrite({
        href: new URL(newTabHref("/privacy?x=1", true), here).href,
        target: "_blank",
        here,
      }),
    ).toBeNull();
    // On the web the link is the plain page (and the guard isn't mounted there).
    expect(newTabHref("/child-safety", false)).toBe("/child-safety");
  });

  it("leaves other sites, mail and other schemes alone", () => {
    expect(sameSiteRewrite({ href: "https://sokosauti.com/", target: "_blank", here })).toBeNull();
    expect(sameSiteRewrite({ href: "https://www.google.com/", target: "_blank", here })).toBeNull();
    expect(
      sameSiteRewrite({ href: "mailto:support@sokosauti.com", target: "_blank", here }),
    ).toBeNull();
  });
});
