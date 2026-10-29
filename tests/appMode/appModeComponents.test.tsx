import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WebOnly } from "../../src/components/app/WebOnly";
import { OpenOnWebLink } from "../../src/components/app/OpenOnWebLink";
import { AppModeRoot } from "../../src/components/app/AppModeRoot";

// The shared app-mode pieces: WebOnly shows its children on the web only,
// OpenOnWebLink is the one control that leaves the app, and AppModeRoot adds
// nothing to the web.

const h = vi.hoisted(() => ({ appMode: false }));

vi.mock("@/lib/appMode", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/appMode")>();
  return { ...actual, useAppMode: () => h.appMode };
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
    expect(renderToStaticMarkup(el())).toBe("<b>WEB</b>");
  });

  it("shows the fallback, or nothing, in the app", () => {
    h.appMode = true;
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
