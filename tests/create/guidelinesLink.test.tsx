// The composer's and first-post dialog's "Guidelines" (spec S5 and S11) open the child safety
// standards in a new tab over the app. In the Android app the same-site link guard
// (src/components/app/AppModeRoot.tsx) loads any same-site new-tab link in the app tab instead,
// which would unload the page and lose the draft, so no link in the create flow or the upload
// feedback may be one the guard rewrites.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const mode = vi.hoisted(() => ({ app: true }));

vi.mock("@/lib/appMode", async (original) => ({
  ...(await original<typeof import("../../src/lib/appMode")>()),
  useAppMode: () => mode.app,
}));

const { GuidelinesLink } = await import("../../src/components/create/GuidelinesLink");
const { sameSiteRewrite } = await import("../../src/lib/appMode");

const here = "https://creators.sokosauti.com/";

function anchor(app: boolean) {
  mode.app = app;
  const html = renderToStaticMarkup(createElement(GuidelinesLink, null, "Guidelines"));
  const href = /href="([^"]+)"/.exec(html)?.[1] ?? "";
  const target = /target="([^"]+)"/.exec(html)?.[1] ?? null;
  return { html, href: href.replace(/&amp;/g, "&"), target };
}

describe("the Guidelines link", () => {
  it("in the Android app, opens in a new tab the link guard leaves alone", () => {
    const a = anchor(true);
    expect(a.target).toBe("_blank");
    expect(a.href).toBe("/child-safety?source=android");
    expect(
      sameSiteRewrite({ href: new URL(a.href, here).href, target: a.target, here }),
    ).toBeNull();
  });

  it("on the web, is the plain page in a new tab", () => {
    const a = anchor(false);
    expect(a.target).toBe("_blank");
    expect(a.href).toBe("/child-safety");
  });

  it("no new-tab link in the create flow or the upload feedback is a fixed same-site path", () => {
    const dirs = ["src/components/create", "src/components/upload"];
    const offenders: string[] = [];
    for (const dir of dirs) {
      for (const file of readdirSync(dir).filter((f) => f.endsWith(".tsx"))) {
        const source = readFileSync(join(dir, file), "utf8");
        for (const tag of source.match(/<a\b[^>]*>/gs) ?? []) {
          if (!/target="_blank"/.test(tag)) continue;
          const href = /href="([^"]*)"/.exec(tag)?.[1];
          if (href === undefined) continue;
          const rewritten = sameSiteRewrite({
            href: new URL(href, here).href,
            target: "_blank",
            here,
          });
          if (rewritten !== null) offenders.push(`${dir}/${file}: ${href}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
