// user-safe-errors C35: Change password never shows the sign-in service's own English.
import { describe, expect, it } from "vitest";
import { passwordChangeError } from "../../src/components/settings/passwordChangeError";
import { authCopy } from "../../src/components/auth/copy";
import { kindSentence } from "../../src/lib/userFacingError";

const authError = (message: string, status?: number, code?: string) =>
  Object.assign(new Error(message), { status, code, name: "AuthApiError" });

describe("passwordChangeError", () => {
  it("says what to do in the page's words", () => {
    expect(
      passwordChangeError(
        authError("New password should be different from the old password.", 422, "same_password"),
      ),
    ).toBe(authCopy.en["pw.same"]);
    expect(passwordChangeError(authError("Password is too weak", 422, "weak_password"))).toBe(
      authCopy.en["pw.weak"],
    );
    expect(passwordChangeError(authError("Auth session missing!", 400))).toBe(
      kindSentence("session"),
    );
    expect(passwordChangeError(new TypeError("Failed to fetch"))).toBe(kindSentence("network"));
    expect(passwordChangeError(authError("Database error updating user", 500))).toBe(
      "We couldn't change your password. Try again.",
    );
  });
});
