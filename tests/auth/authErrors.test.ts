import { describe, expect, it, vi } from "vitest";
import {
  forgotProblem,
  isNetworkError,
  resetProblem,
  signInProblem,
  signUpProblem,
} from "../../src/components/auth/authErrors";
import { authCopy } from "../../src/components/auth/copy";
import { UserFacingError, toPublicError } from "../../src/lib/userFacingError";

// creators-social SPEC §4.4: every failure becomes a key whose words are in the copy module, and a
// wrong password reads exactly like an unknown name (no account enumeration).

const supabaseError = (message: string, status?: number, code?: string) =>
  Object.assign(new Error(message), { status, code, name: "AuthApiError" });

describe("sign-in", () => {
  it("a wrong password and an unknown username or brand end in the same key", () => {
    // unifiedSignIn throws these exact words for a known creator with a wrong password, an unknown
    // name, and a brand SokoSauti refused.
    expect(signInProblem(new Error("Incorrect username or password"))).toBe("creds");
    expect(signInProblem({ message: "Incorrect username or password" })).toBe("creds");
  });

  it("maps 429 and the server's throttle words to rate", () => {
    expect(signInProblem(new Error("Too many attempts. Please wait and try again."))).toBe("rate");
    expect(signInProblem(supabaseError("Request rate limit reached", 429))).toBe("rate");
  });

  it("maps a request that never arrived to network", () => {
    expect(signInProblem(new TypeError("Failed to fetch"))).toBe("network");
    expect(signInProblem(supabaseError("fetch failed", 0))).toBe("network");
    expect(isNetworkError(new TypeError("Load failed"))).toBe(true);
  });

  it("a brand whose SokoSauti password was accepted reads its suspension and a username clash", () => {
    // Thrown only after SokoSauti accepted the brand's password (brand-auth.functions.ts and
    // refuseIfSuspended); a suspended creator's own sign-in is refused as a wrong password.
    expect(
      signInProblem(new Error("This account is suspended. Contact support@sokosauti.com.")),
    ).toBe("suspended");
    expect(
      signInProblem(new Error("This brand username is already used by a creator account")),
    ).toBe("brandTaken");
    expect(signInProblem(new Error("This brand username is already used by another account"))).toBe(
      "brandTaken",
    );
    // An unknown name and a wrong password still read the same.
    expect(signInProblem(new Error("Incorrect username or password"))).toBe("creds");
    expect(
      signInProblem(new Error("Couldn't check this account just now. Please try again.")),
    ).toBe("internal");
  });

  it("maps anything else to internal, never echoing it", () => {
    expect(signInProblem(new Error("Sign-in is temporarily unavailable"))).toBe("internal");
    expect(signInProblem(supabaseError("Invalid token hash", 403))).toBe("internal");
    expect(signInProblem(undefined)).toBe("internal");
  });
});

describe("sign-up", () => {
  it("treats an address that already has an account as the normal Check your email result", () => {
    expect(
      signUpProblem(supabaseError("User already registered", 422, "user_already_exists")),
    ).toBe("exists");
    expect(signUpProblem(supabaseError("Email address already exists", 422, "email_exists"))).toBe(
      "exists",
    );
    expect(signUpProblem(new Error("User already registered"))).toBe("exists");
  });

  it("shows weak_password under the field", () => {
    expect(
      signUpProblem(
        supabaseError("Password should be at least 6 characters.", 422, "weak_password"),
      ),
    ).toBe("weak");
  });

  it("shows the email send limit as its banner", () => {
    expect(
      signUpProblem(supabaseError("Email rate limit exceeded", 429, "over_email_send_rate_limit")),
    ).toBe("limit");
  });

  it("shows an address Supabase refuses under the email field", () => {
    expect(
      signUpProblem(supabaseError("Email address is invalid", 400, "email_address_invalid")),
    ).toBe("email");
  });

  it("maps a network failure and anything else to the failed banner", () => {
    expect(signUpProblem(new TypeError("Failed to fetch"))).toBe("failed");
    expect(signUpProblem(supabaseError("Database error saving new user", 500))).toBe("failed");
  });
});

describe("forgot password", () => {
  it("shows only a network failure; every answer from Supabase reads as sent", () => {
    expect(forgotProblem(new TypeError("Failed to fetch"))).toBe("network");
    expect(forgotProblem(supabaseError("User not found", 400))).toBeNull();
    expect(
      forgotProblem(
        supabaseError("For security purposes, you can only request this after 30 seconds.", 429),
      ),
    ).toBeNull();
  });
});

describe("reset password", () => {
  it("maps updateUser's failures", () => {
    expect(
      resetProblem(
        supabaseError("Password should be at least 8 characters.", 422, "weak_password"),
      ),
    ).toBe("weak");
    expect(
      resetProblem(
        supabaseError(
          "New password should be different from the old password.",
          422,
          "same_password",
        ),
      ),
    ).toBe("same");
    expect(
      resetProblem(
        Object.assign(new Error("Auth session missing!"), {
          status: 400,
          name: "AuthSessionMissingError",
        }),
      ),
    ).toBe("expired");
    expect(resetProblem(new TypeError("Failed to fetch"))).toBe("network");
    expect(resetProblem(supabaseError("Unexpected failure", 500))).toBe("internal");
  });
});

describe("the words are the page's own", () => {
  it("every key has its words in the copy module, never Supabase's", () => {
    const en = authCopy.en as Record<string, string>;
    for (const key of ["creds", "rate", "network", "internal"]) {
      expect(en[`err.${key}.title`]).toBeTruthy();
      expect(en[`err.${key}.body`]).toBeTruthy();
    }
    for (const key of ["up.limit", "up.failed"]) {
      expect(en[`${key}.title`]).toBeTruthy();
    }
    expect(en["pw.weak"]).not.toMatch(/should be at least/);
    const all = Object.values(en).join(" ");
    expect(all).not.toMatch(/already registered|already exists|User not found/i);
  });
});

// user-safe-errors 5B.2: unifiedSignIn's refusals cross as UserFacingErrors with a code; the code
// decides, and a technical error the server replaced never reads as a credential problem.
describe("sign-in after the server's error boundary", () => {
  it("reads unifiedSignIn's codes", () => {
    expect(
      signInProblem(new UserFacingError("Incorrect username or password", "credentials")),
    ).toBe("creds");
    expect(
      signInProblem(
        new UserFacingError("Too many attempts. Please wait and try again.", "rate_limited"),
      ),
    ).toBe("rate");
    expect(
      signInProblem(
        new UserFacingError(
          "This account is suspended. Contact support@sokosauti.com.",
          "suspended",
        ),
      ),
    ).toBe("suspended");
    expect(
      signInProblem(
        new UserFacingError(
          "This brand username is already used by another account",
          "brand_taken",
        ),
      ),
    ).toBe("brandTaken");
  });

  it("a replaced technical error is internal", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const replaced = toPublicError(
      new Error("Missing Supabase environment variable(s): SUPABASE_URL"),
    );
    log.mockRestore();
    expect(signInProblem(replaced)).toBe("internal");
  });
});
