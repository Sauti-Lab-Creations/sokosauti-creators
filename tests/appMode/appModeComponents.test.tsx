import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WebOnly } from "../../src/components/app/WebOnly";
import { OpenOnWebLink } from "../../src/components/app/OpenOnWebLink";
import { AppModeRoot } from "../../src/components/app/AppModeRoot";
import type { AppPurchases } from "../../src/lib/appPurchases";

// The shared app-mode pieces: WebOnly hides its children only in the app under
// Play Billing, OpenOnWebLink is the one control that leaves the app (Play
// Billing only), and AppModeRoot adds nothing to the web.

const h = vi.hoisted(() => ({ appMode: false, purchases: "web_checkout" as AppPurchases }));

vi.mock("@/lib/appMode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/appMode")>();
  return { ...actual, useAppMode: () => h.appMode };
});
vi.mock("@/lib/appPurchases", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/appPurchases")>();
  return {
    ...actual,
    get APP_PURCHASES() {
      return h.purchases;
    },
  };
});
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, useLocation: () => ({ pathname: "/auth", searchStr: "" }) };
});

describe("WebOnly", () => {
  const el = () =>
    createElement(
      WebOnly,
      { fallback: createElement("i", null, "APP") },
      createElement("b", null, "WEB"),
    );

  it("shows its children on the web", () => {
    h.appMode = false;
    h.purchases = "play_billing";
    expect(renderToStaticMarkup(el())).toBe("<b>WEB</b>");
  });

  it("shows its children in the app while it takes payments like the web", () => {
    h.appMode = true;
    h.purchases = "web_checkout";
    expect(renderToStaticMarkup(el())).toBe("<b>WEB</b>");
  });

  it("shows the fallback, or nothing, in the app under Play Billing", () => {
    h.appMode = true;
    h.purchases = "play_billing";
    expect(renderToStaticMarkup(el())).toBe("<i>APP</i>");
    expect(
      renderToStaticMarkup(createElement(WebOnly, null, createElement("b", null, "WEB"))),
    ).toBe("");
  });
});

describe("OpenOnWebLink", () => {
  it("is a link to the browser intent for the sign-up page", () => {
    const html = renderToStaticMarkup(
      createElement(OpenOnWebLink, { target: { kind: "signup" }, className: "btn" }, "Create"),
    );
    expect(html).toMatch(/^<a /);
    expect(html).toContain('class="btn"');
    expect(html).toMatch(
      /href="intent:\/\/creators\.sokosauti\.com\/auth\?mode=signup&amp;source=web#Intent;/,
    );
    expect(html).toContain("package=com.android.chrome");
    expect(html).toContain(">Create</a>");
  });
});

describe("AppModeRoot", () => {
  it("renders nothing on the web and in the PWA", () => {
    h.appMode = false;
    expect(renderToStaticMarkup(createElement(AppModeRoot))).toBe("");
  });
});
