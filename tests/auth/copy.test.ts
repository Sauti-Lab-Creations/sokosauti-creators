import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { authCopy, placeholders } from "../../src/components/auth/copy";

// The auth copy module (creators-social SPEC §4.6): every `t("…")` used by the auth pages exists in
// English, and the Swahili drafts are a subset of the English keys with the same {slots} and
// [link] marks.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const en = authCopy.en as Record<string, string>;
const sw = authCopy.sw as Record<string, string | undefined>;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const SOURCES = [
  ...files(join(ROOT, "src/components/auth")),
  join(ROOT, "src/routes/auth.tsx"),
  join(ROOT, "src/routes/reset-password.tsx"),
];

const links = (text: string) => Array.from(text.matchAll(/\[[^\]]+\]/g)).length;

describe("auth copy", () => {
  const used = new Map<string, string>();
  for (const path of SOURCES) {
    const src = readFileSync(path, "utf8");
    // copy.ts defines the lines (its comments mention `t("...")`); the pages that import it use them.
    if (path.endsWith("/copy.ts") || !/from "(?:\.\/copy|@\/components\/auth\/copy)"/.test(src)) {
      continue;
    }
    for (const m of src.matchAll(/\bt\(\s*"([^"]+)"/g)) used.set(m[1]!, relative(ROOT, path));
  }

  it("the pages use the module", () => {
    expect(used.size).toBeGreaterThan(40);
  });

  it("every key the pages use exists in English", () => {
    const missing = [...used].filter(([key]) => !(key in en)).map(([k, f]) => `${f}: ${k}`);
    expect(missing).toEqual([]);
  });

  it("every English key is used", () => {
    expect(Object.keys(en).filter((key) => !used.has(key))).toEqual([]);
  });

  it("the Swahili drafts are English keys with the same slots and link marks", () => {
    for (const [key, text] of Object.entries(sw)) {
      expect(en, key).toHaveProperty(key);
      expect(placeholders(text!).sort(), key).toEqual(placeholders(en[key]!).sort());
      expect(links(text!), key).toBe(links(en[key]!));
    }
  });

  it("has a Swahili draft for every line", () => {
    expect(Object.keys(en).filter((key) => !sw[key])).toEqual([]);
  });

  it("keeps the words the Android app and the legal records rely on", () => {
    expect(en["app.new"]).toBe("New to SokoSauti Creators?");
    expect(en["app.cta"]).toBe("Create your account");
    expect(en["agree.privacy"]).toBe("I agree to the [Privacy Policy]");
    expect(en["agree.terms"]).toBe("I agree to the [Terms & Conditions]");
    expect(en["err.creds.title"]).toBe("Incorrect username or password.");
    // The sign-in throttle's own sentence (security week 1, CR-S1: 15-minute windows).
    expect(en["err.rate.title"] + " " + en["err.rate.body"]).toBe(
      "Too many tries. Wait 15 minutes and try again.",
    );
    expect(en["reset.done"]).toBe("Password updated. You're signed in.");
  });
});
