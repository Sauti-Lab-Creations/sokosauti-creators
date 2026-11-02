import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { APP_PATHS } from "../../src/lib/appMode";
import { SAFETY_EMAIL } from "../../src/lib/reports";

// The public page linked from Google Play as the "Safety standards URL" (Child Safety Standards
// policy). It names in-app paths, so the labels are checked against the source they name.

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, children, ...rest }: { to: string; children?: unknown }) =>
      createElement("a", { href: to, ...rest }, children as never),
  };
});
// The Report sheet needs a session and server functions; the page only mounts it on a tap.
vi.mock("../../src/components/report/ReportSheet", () => ({ ReportSheet: () => null }));

const { Route } = await import("../../src/routes/child-safety");

const page = () => renderToStaticMarkup(createElement(Route.options.component!));
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const source = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

describe("/child-safety route", () => {
  it("is an indexable page with its own title and canonical URL", () => {
    const head = Route.options.head!({} as never) as {
      meta: Array<Record<string, string>>;
      links: Array<Record<string, string>>;
    };
    expect(head.meta).toContainEqual({ title: "Child Safety Standards · SokoSauti Creators" });
    expect(head.links).toContainEqual({
      rel: "canonical",
      href: "https://creators.sokosauti.com/child-safety",
    });
    expect(JSON.stringify(head)).not.toMatch(/noindex/);
  });

  it("opens in the Android app and is in the sitemap", () => {
    expect(APP_PATHS.test("/child-safety")).toBe(true);
    expect(source("src/routes/sitemap[.]xml.ts")).toContain('path: "/child-safety"');
  });
});

describe("the page", () => {
  const t = text(page());
  const html = page();

  it("publishes standards against CSAE and names the app", () => {
    expect(t).toContain("Child Safety Standards");
    expect(t).toContain("child sexual abuse and exploitation (CSAE)");
    expect(t).toContain("SokoSauti for Creators app on Google Play");
    expect(t).toMatch(/zero tolerance/i);
  });

  it("says who may use the app and what is not allowed", () => {
    expect(t).toContain("You must be 18 or older");
    for (const term of [
      "Child sexual abuse material (CSAM)",
      "Grooming",
      "Sextortion",
      "Trafficking",
    ]) {
      expect(t, term).toContain(term);
    }
  });

  it("explains in-app reporting and the email route, and what happens next", () => {
    expect(t).toContain("Report a concern");
    expect(t).toContain("Report a safety concern");
    expect(t).toContain("Child sexual abuse or exploitation");
    expect(html).toContain(`href="mailto:${SAFETY_EMAIL}?subject=Child%20safety%20report"`);
    expect(t).toContain("reviewed first, within 24 hours");
  });

  it("names the laws and the authorities, and emergency numbers", () => {
    for (const s of [
      "Children Act, 2022",
      "Sexual Offences Act, 2006",
      "Computer Misuse and Cybercrimes Act, 2018",
      "Directorate of Criminal Investigations",
      "NCMEC CyberTipline",
      "999",
      "112",
      "116",
    ]) {
      expect(t, s).toContain(s);
    }
  });

  it("links the Terms and the Privacy Policy, and no PDF", () => {
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/privacy"');
    expect(html).not.toMatch(/\.pdf/i);
  });
});

describe("the in-app paths the page names exist", () => {
  it("feed posts have a ⋯ Report button and the post view a flag", () => {
    const feed = source("src/components/FeedPost.tsx");
    expect(feed).toContain("MoreHorizontal");
    expect(feed).toContain('aria-label="Report"');
    const detail = source("src/components/PostDetailSheet.tsx");
    expect(detail).toContain("<Flag");
    expect(detail).toContain('aria-label="Report"');
  });

  it("reels have Report in their buttons: on the left of the screen, or under a wide reel", () => {
    // The page says where (reels-rename 7.5).
    expect(text(page())).toContain(
      "On a reel, tap Report in its buttons: on the left of the screen, or under a wide reel.",
    );
    // The Reels page draws its chrome with VideoSlideChrome (create-v3 1.5) in both layouts.
    const reels = source("src/components/reels/ReelsPage.tsx");
    expect(reels).toContain("<VideoSlideChrome");
    expect(reels).toContain('layout="stacked"');
    const chrome = source("src/components/videos/VideoSlideChrome.tsx");
    // Overlay: the rail down the left has Report.
    expect(chrome).toContain('label="Report"');
    expect(chrome).toContain("function SlideRail");
    expect(chrome).toMatch(/const RAIL\s*=\s*\n?\s*"absolute left-1/);
    // Stacked: the row of actions under the reel has Report (rendered in tests/reels/reelsPage.test.tsx).
    const row = chrome.slice(chrome.indexOf("function ActionsRow"));
    expect(row).toContain('aria-label={t("reels.report.a11y")}');
  });

  it("comments have Report under them", () => {
    expect(source("src/components/CommentsPanel.tsx")).toMatch(/>\s*Report\s*</);
    expect(source("src/components/PostDetailSheet.tsx")).toMatch(/>\s*Report\s*</);
  });

  it("profiles, stories and chats have a flag at the top", () => {
    expect(source("src/routes/c.$handle.tsx")).toContain('aria-label="Report account"');
    // The story viewer moved out of the tray (creators-social SPEC §12); the flag went with it.
    const viewer = source("src/components/chat/StoryViewer.tsx");
    expect(viewer).toContain('aria-label="Report story"');
    // In the top row with Close (SPEC §8.2), on someone else's story, for the story and the account.
    const flag = viewer.indexOf('aria-label="Report story"');
    expect(flag).toBeGreaterThan(viewer.indexOf('role="progressbar"'));
    expect(flag).toBeLessThan(viewer.indexOf('t("viewer.close")'));
    expect(viewer).toMatch(/\{!own && \(\s*<button[\s\S]{0,200}?setSheet\("report"\)/);
    expect(viewer).toContain('type: "story"');
    expect(viewer).toContain('type: "profile"');
    expect(source("src/routes/chat.$conversationId.tsx")).toContain('aria-label="Report chat"');
  });

  it("a chat can be reported from the Chat list's row sheet as well as the conversation", () => {
    // The row sheet (long press, right click or the context-menu key) ends in Report chat, with
    // the same subjects as the conversation's flag.
    expect(source("src/routes/chat.index.tsx")).toContain('aria-label="Report chat"');
    expect(source("src/routes/chat.index.tsx")).toContain("chatReportSubjects(");
    expect(source("src/routes/chat.$conversationId.tsx")).toContain("chatReportSubjects(");
  });

  it("a message can be reported from its long-press sheet", () => {
    const convo = source("src/routes/chat.$conversationId.tsx");
    expect(convo).toContain('aria-label="Report message"');
    expect(convo).toContain("messageReportSubjects(");
    expect(source("src/components/chat/reportSubjects.ts")).toContain('type: "message"');
  });

  it("Account settings has Report a safety concern and links these standards", () => {
    const account = source("src/components/settings/AccountSection.tsx");
    expect(account).toContain("Report a safety concern");
    expect(account).toContain('to="/child-safety"');
    expect(source("src/routes/account.tsx")).toContain('aria-label="Account settings"');
  });

  it("the Terms and the Privacy Policy link these standards", () => {
    expect(source("src/routes/terms.tsx")).toContain('to="/child-safety"');
    expect(source("src/routes/privacy.tsx")).toContain('to="/child-safety"');
  });
});
