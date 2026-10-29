import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Route } from "../../src/routes/delete-account";
import { DELETE_MAILTO } from "../../src/components/account/DeleteAccountPage";

// The public page linked from the Google Play listing as the account deletion
// URL. Its steps and labels describe the creators app, so the labels are
// checked against the source they name.

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ to, hash, children, ...rest }: { to: string; hash?: string; children?: unknown }) =>
      createElement("a", { href: `${to}${hash ? `#${hash}` : ""}`, ...rest }, children as never),
  };
});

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

describe("/delete-account route", () => {
  it("is an indexable page with its own title and canonical URL", () => {
    const head = Route.options.head!({} as never) as {
      meta: Array<Record<string, string>>;
      links: Array<Record<string, string>>;
    };
    expect(head.meta).toContainEqual({ title: "Delete Your SokoSauti Creators Account" });
    expect(head.meta).toContainEqual({
      property: "og:title",
      content: "Delete Your SokoSauti Creators Account",
    });
    expect(head.meta.find((m) => m["name"] === "description")?.["content"]).toContain(
      "SokoSauti Creators",
    );
    expect(head.links).toContainEqual({
      rel: "canonical",
      href: "https://creators.sokosauti.com/delete-account",
    });
    expect(head.meta.some((m) => m["name"] === "robots")).toBe(false);
  });
});

describe("the page", () => {
  it("names the app and says when the page was updated", () => {
    const html = page();
    expect(html).toMatch(/<h1[^>]*>Delete your SokoSauti Creators account<\/h1>/);
    expect(text(html)).toContain(
      "in the SokoSauti Creators app on Google Play and at creators.sokosauti.com",
    );
    expect(text(html)).toContain("Last updated: October 29, 2026");
    expect(text(html)).toContain("SokoSauti is a product of Sauti Lab Creations Inc.");
  });

  it("shows the steps in order: the signed-in path, then the email path", () => {
    const t = text(page());
    const steps = [
      "Steps at a glance",
      "Sign in",
      "How to delete your account",
      "Option A",
      "Account settings",
      "Danger zone",
      "Delete account",
      "Type DELETE",
      "Account deleted",
      "Option B",
      "Forgot password?",
      "Continue with Google",
      "support@sokosauti.com",
    ];
    let at = -1;
    for (const step of steps) {
      const next = t.indexOf(step, at + 1);
      expect(next, step).toBeGreaterThan(at);
      at = next;
    }
  });

  it("links to sign-in, and to an email with the subject and the account details", () => {
    const html = page();
    expect(html).toContain('href="/auth"');
    const mailto = html.match(/href="(mailto:[^"]+)"/)?.[1] ?? "";
    const url = new URL(mailto.replace(/&amp;/g, "&"));
    expect(url.pathname).toBe("support@sokosauti.com");
    expect(url.searchParams.get("subject")).toBe("Delete my SokoSauti Creators account");
    expect(url.searchParams.get("body")).toContain("Account email:");
    expect(DELETE_MAILTO).toContain("subject=Delete%20my%20SokoSauti%20Creators%20account");
    const t = text(html);
    expect(t).toContain("Account deletion: support@sokosauti.com");
    expect(t).toContain("Privacy: privacy@sokosauti.com");
  });

  it("explains the refusal for money held or owed, and what to do", () => {
    const t = text(page());
    expect(t).toContain("we don't delete an account while money is held or owed to the creator");
    expect(t).toContain("a collaboration that is funded or pending, or a payout that is pending");
    expect(t).toContain(
      "Finish or cancel the collaboration, or wait for the payout, then try again",
    );
  });

  it("offers disabling the profile as the way to hide it without deleting", () => {
    expect(text(page())).toContain("Use Disable account in the same section");
  });

  it("lists what is deleted", () => {
    const t = text(page());
    expect(t).toContain("What we delete");
    for (const item of [
      "Profile",
      "Posts",
      "Chats and messages",
      "Comments, likes and saves",
      "Stories",
      "Follows and subscriptions",
      "Notifications",
      "Premium subscription",
      "Sign-in details",
      "Promo use",
      "Your copy of a SokoSauti brand",
    ]) {
      expect(t, item).toContain(item);
    }
    expect(t).toContain("we ask Paystack to stop any card renewal");
  });

  it("lists what is kept, each kept item with its period", () => {
    const t = text(page());
    expect(t).toContain("What we keep, and for how long");
    for (const [title, period] of [
      ["Payment and payout records", "7 years"],
      ["Collaboration records", "7 years"],
      ["Opt-out records", "No set end date"],
      ["Hosting backups", "Up to 30 days"],
    ]) {
      const at = t.indexOf(title);
      expect(at, title).toBeGreaterThan(-1);
      expect(t.slice(at, at + 200), title).toContain(period);
    }
    expect(t).toContain("no longer carry your user ID");
    expect(t).toContain("we never email you again");
  });

  it("makes no turnaround promise the Privacy Policy does not back", () => {
    const t = text(page());
    expect(t).not.toMatch(/within \d+ days|as soon as we can|respond within|reply within/i);
  });

  it("carries no Premium purchase copy and no link that buys or changes a plan", () => {
    const html = page();
    const t = text(html);
    expect(t).not.toMatch(
      /upgrade|go premium|see plans|checkout|top up|\bbuy\b|subscribe now|renew now|choose a plan|manage premium/i,
    );
    expect(html).not.toMatch(/href="\/billing|href="\/pricing|href="[^"]*paystack\.com/);
  });

  it("points to the privacy policy and the terms", () => {
    const html = page();
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
  });
});

describe("the labels the page names exist in the app", () => {
  it("the Account section has Sign out, Disable account, the Danger zone and Delete account", () => {
    const src = source("src/components/settings/AccountSection.tsx");
    for (const label of ["Sign out", "Disable account", "Danger zone", "Delete account"]) {
      expect(src, label).toContain(label);
    }
    expect(src).toContain('const DELETE_WORD = "DELETE"');
    expect(src).toContain("Permanently remove your profile and data.");
  });

  it("Settings says Account deleted and leaves the app's root after a delete", () => {
    const src = source("src/routes/settings.tsx");
    expect(src).toContain('toast("Account deleted")');
    expect(src).toContain("deleteFn()");
  });

  it("the Account tab and the gear icon's Account settings label are as described", () => {
    expect(source("src/components/AppShell.tsx")).toContain('to: "/account", label: "Account"');
    expect(source("src/routes/account.tsx")).toContain('aria-label="Account settings"');
  });

  it("the sign-in page has Forgot password?, Continue with Google and Sign in", () => {
    const src = source("src/routes/auth.tsx");
    expect(src).toContain("Forgot password?");
    expect(src).toContain("Continue with Google");
    expect(src).toContain('"Sign in"');
  });
});
