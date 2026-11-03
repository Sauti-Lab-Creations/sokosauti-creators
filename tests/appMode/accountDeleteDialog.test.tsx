import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DialogError, settleAction } from "../../src/components/settings/AccountSection";
import { UserFacingError } from "../../src/lib/userFacingError";

// A refusal or failure of Delete account stays on screen: the dialog keeps it, inline,
// instead of a toast that times out. The dialog renders in a portal (nothing on the
// server), so its parts are checked on their own and its wiring in the source.

const source = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");

/** A sample of the server's message (account-deletion.server.ts) when Paystack stopped the subscription but the data stayed. */
const CANCELLED_NOT_DELETED =
  "Your Premium subscription was cancelled, but your account was not deleted. Email support@sokosauti.com to finish deleting it.";

describe("settleAction", () => {
  it("is null when the action succeeds", async () => {
    await expect(settleAction(async () => undefined, "Couldn't delete account")).resolves.toBe(
      null,
    );
  });

  // The server's refusals arrive as UserFacingErrors (AccountDeletionError is one); any other
  // error's text is technical and never shown (user-safe-errors C37).
  it("keeps the server's message as given, so the true state is shown", async () => {
    const refused = "We can't delete your account while a collaboration is funded.";
    await expect(
      settleAction(async () => {
        throw new UserFacingError(refused, "refused");
      }, "Couldn't delete account"),
    ).resolves.toBe(refused);
    await expect(
      settleAction(async () => {
        throw new UserFacingError(CANCELLED_NOT_DELETED, "unavailable");
      }, "Couldn't delete account"),
    ).resolves.toBe(CANCELLED_NOT_DELETED);
  });

  it("never shows a technical error's text", async () => {
    await expect(
      settleAction(async () => {
        throw new Error("Unauthorized: Invalid token");
      }, "Couldn't delete account"),
    ).resolves.toBe("Couldn't delete account");
  });

  it("falls back to its own line when the failure carries no message", async () => {
    await expect(
      settleAction(async () => {
        throw "offline";
      }, "Couldn't delete account"),
    ).resolves.toBe("Couldn't delete account");
    await expect(
      settleAction(async () => {
        throw new Error("");
      }, "Couldn't delete account"),
    ).resolves.toBe("Couldn't delete account");
  });
});

describe("DialogError", () => {
  it("shows the message as an alert, so a screen reader announces it", () => {
    const html = renderToStaticMarkup(
      createElement(DialogError, { message: CANCELLED_NOT_DELETED }),
    );
    expect(html).toMatch(/^<p role="alert"[^>]*>/);
    expect(html).toContain("was cancelled, but your account was not deleted");
  });

  it("renders nothing without a message", () => {
    expect(renderToStaticMarkup(createElement(DialogError, { message: null }))).toBe("");
  });
});

describe("wiring", () => {
  const section = source("src/components/settings/AccountSection.tsx");
  const settings = source("src/routes/settings.tsx");

  it("the dialog closes only on success, and keeps a failure's message in it", () => {
    const at = section.indexOf("const run = async");
    const run = section.slice(at, section.indexOf("return (", at));
    expect(run).toContain("const failure = await settleAction(action, fallback);");
    expect(run).toMatch(/if \(failure\) setError\(failure\);\s*else close\(\);/);
    // Closing (Keep my account) clears the message for the next time.
    const close = section.slice(
      section.indexOf("const close = "),
      section.indexOf("const requestClose"),
    );
    expect(close).toContain("setError(null);");
  });

  it("the delete dialog shows the message above its buttons", () => {
    const dialog = section.slice(section.indexOf('open={dialog === "delete"}'));
    expect(dialog.indexOf("<DialogError message={error} />")).toBeGreaterThan(-1);
    expect(dialog.indexOf("<DialogError message={error} />")).toBeLessThan(
      dialog.indexOf("<AlertDialogFooter>"),
    );
    expect(dialog).toContain('void run(onDelete, "Couldn\'t delete account");');
  });

  it("settings lets the deletion's error through instead of a toast", () => {
    const onDelete = settings.slice(
      settings.indexOf("const onDelete = async"),
      settings.indexOf("return (", settings.indexOf("const onDelete = async")),
    );
    expect(onDelete).toContain("await deleteFn();");
    expect(onDelete).not.toContain("catch");
    expect(onDelete).not.toContain("toast.error");
    expect(onDelete).toContain('toast("Account deleted")');
  });
});
