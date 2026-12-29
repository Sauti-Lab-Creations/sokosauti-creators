import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RESET_PASSWORD_MIN, SIGNUP_PASSWORD_MIN } from "../../src/lib/auth/password";
import { t } from "../../src/components/auth/copy";

// The shortest password each flow accepts (creators-social SPEC §4.7 gap 5, owner question Q15).
// Until the owner decides, each flow keeps exactly the minimum it had before the redesign, behind
// one named constant: sign-up had none of its own (Supabase Auth refuses under 6, its default) and
// /reset-password asked for 8. The pages state the rule from the same constant they check.

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${path}`, import.meta.url)), "utf8");

describe("password minimums", () => {
  it("keep today's minimum per flow: sign-up 6 (Supabase's), reset 8", () => {
    expect(SIGNUP_PASSWORD_MIN).toBe(6);
    expect(RESET_PASSWORD_MIN).toBe(8);
  });

  it("sign-up checks and states SIGNUP_PASSWORD_MIN, and only that", () => {
    const src = read("components/auth/SignUpAccount.tsx");
    expect(src).toContain('import { SIGNUP_PASSWORD_MIN } from "@/lib/auth/password";');
    expect(src).toContain("password.length < SIGNUP_PASSWORD_MIN");
    expect(src).toContain("rule={SIGNUP_PASSWORD_MIN}");
    expect(src).not.toMatch(/RESET_PASSWORD_MIN|length < \d/);
  });

  it("/reset-password checks and states RESET_PASSWORD_MIN, and only that", () => {
    const src = read("routes/reset-password.tsx");
    expect(src).toContain('import { RESET_PASSWORD_MIN } from "@/lib/auth/password";');
    expect(src).toContain("password.length < RESET_PASSWORD_MIN");
    expect(src).toContain("rule={RESET_PASSWORD_MIN}");
    expect(src).not.toMatch(/SIGNUP_PASSWORD_MIN|length < \d/);
  });

  it("the forgot result promises the reset page's rule", () => {
    expect(read("components/auth/CheckEmail.tsx")).toContain(
      't("forgot.s2sub", { n: RESET_PASSWORD_MIN })',
    );
  });

  it("the rule and the error read the number", () => {
    expect(t("pw.rule", { n: SIGNUP_PASSWORD_MIN })).toBe("At least 6 characters");
    expect(t("pw.short", { n: RESET_PASSWORD_MIN })).toBe("Use at least 8 characters.");
    expect(t("forgot.s2sub", { n: RESET_PASSWORD_MIN })).toBe(
      "At least 8 characters. You'll stay signed in.",
    );
  });
});
