import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The app bar (creators-social SPEC §3): only the wordmark and the bell. The `title` prop that put
// "Premium", "Profile" or "Creator" beside the wordmark is gone, so no page can bring a word back.

const SRC = fileURLToPath(new URL("../../src", import.meta.url));
const read = (path: string) => readFileSync(join(SRC, path), "utf8");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("AppShell's app bar", () => {
  const shell = read("components/AppShell.tsx");

  it("has no title prop and renders no title beside the wordmark", () => {
    const props = shell.slice(shell.indexOf("export function AppShell("), shell.indexOf("}) {"));
    expect(props).not.toMatch(/\btitle\b/);
    expect(shell).not.toContain("{title}");
    expect(shell).toContain('aria-label="SokoSauti home"');
    expect(shell).toContain('alt="SokoSauti"');
  });

  it("draws the bell 44 px wide and tall, in a 76 px bar (20 + 44 + 12)", () => {
    expect(shell).toMatch(/className="relative grid h-11 w-11 [^"]*"\s+aria-label="Notifications"/);
    expect(shell).toContain("px-5 pt-5 pb-3");
  });

  it("no caller passes title to AppShell", () => {
    const callers: string[] = [];
    for (const path of files(SRC)) {
      const src = readFileSync(path, "utf8");
      for (const tag of src.matchAll(/<AppShell\b[^>]*>/g)) {
        callers.push(path);
        expect(tag[0], path).not.toMatch(/\btitle=/);
      }
    }
    // billing, account and the creator page all still use the shell
    expect(callers.some((p) => p.endsWith("routes/billing.tsx"))).toBe(true);
    expect(callers.some((p) => p.endsWith("routes/account.tsx"))).toBe(true);
    expect(callers.some((p) => p.endsWith("routes/c.$handle.tsx"))).toBe(true);
  });
});
