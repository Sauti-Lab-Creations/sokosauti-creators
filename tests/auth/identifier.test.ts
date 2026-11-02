import { describe, expect, it } from "vitest";
import { isEmailIdentifier, looksLikeEmail, signInIdentifier } from "../../src/lib/auth/identifier";

// creators-social SPEC §4.7 (MAP 4.3 gap 3): "@iam_ian" signs in as the username iam_ian.
describe("signInIdentifier", () => {
  it("removes one leading @ from a username", () => {
    expect(signInIdentifier("@iam_ian")).toBe("iam_ian");
    expect(signInIdentifier("  @iam_ian ")).toBe("iam_ian");
  });

  it("trims an email and keeps its @", () => {
    expect(signInIdentifier("  ian@x.com ")).toBe("ian@x.com");
  });

  it("removes only one @", () => {
    expect(signInIdentifier("@@iam_ian")).toBe("@iam_ian");
    expect(signInIdentifier("@ian@x.com")).toBe("ian@x.com");
  });

  it("leaves a plain username alone", () => {
    expect(signInIdentifier("iam_ian")).toBe("iam_ian");
    expect(signInIdentifier("   ")).toBe("");
  });
});

describe("email checks", () => {
  it("tells an email identifier from a username", () => {
    expect(isEmailIdentifier("ian@x.com")).toBe(true);
    expect(isEmailIdentifier("iam_ian")).toBe(false);
  });

  it("wants a whole address before an email is sent", () => {
    expect(looksLikeEmail("ian@example.com")).toBe(true);
    expect(looksLikeEmail(" ian@example.com ")).toBe(true);
    expect(looksLikeEmail("ian@example")).toBe(false);
    expect(looksLikeEmail("ian example.com")).toBe(false);
    expect(looksLikeEmail("")).toBe(false);
  });
});
