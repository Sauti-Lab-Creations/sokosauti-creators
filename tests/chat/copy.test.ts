import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { chatCopy, placeholders } from "../../src/components/chat/copy";

// Chat's copy module (creators-social SPEC §5.5, §6.4, §7): every `t("…")` the Chat list, a
// conversation, the stories tray and the add story screen use exists in English; every English
// line is used; the Swahili drafts are English keys with the same {slots}. The words a test or
// the child-safety page relies on are pinned here too.

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const en = chatCopy.en as Record<string, string>;
const sw = chatCopy.sw as Record<string, string | undefined>;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const SOURCES = [
  ...files(join(ROOT, "src/components/chat")),
  join(ROOT, "src/routes/chat.index.tsx"),
  join(ROOT, "src/routes/chat.$conversationId.tsx"),
];

describe("chat copy", () => {
  const used = new Map<string, string>();
  for (const path of SOURCES) {
    let src = readFileSync(path, "utf8");
    if (path.endsWith("/chat/copy.ts")) {
      // copy.ts defines the lines; only its helpers after `t` use them.
      src = src.slice(src.indexOf("export function t("));
    } else if (!/from "(?:\.\/copy|@\/components\/chat\/copy)"/.test(src)) {
      continue;
    }
    for (const m of src.matchAll(/\bt\(\s*"([^"]+)"/g)) used.set(m[1]!, relative(ROOT, path));
  }

  it("the screens use the module", () => {
    expect(used.size).toBeGreaterThan(60);
  });

  it("every key the screens use exists in English", () => {
    const missing = [...used].filter(([key]) => !(key in en)).map(([k, f]) => `${f}: ${k}`);
    expect(missing).toEqual([]);
  });

  it("every English key is used", () => {
    expect(Object.keys(en).filter((key) => !used.has(key))).toEqual([]);
  });

  it("the Swahili drafts are English keys with the same slots, one for every line", () => {
    for (const [key, text] of Object.entries(sw)) {
      expect(en, key).toHaveProperty(key);
      expect(placeholders(text!).sort(), key).toEqual(placeholders(en[key]!).sort());
    }
    expect(Object.keys(en).filter((key) => !sw[key])).toEqual([]);
  });

  it("keeps the Report words and today's story file lines", () => {
    expect(en["act.report"]).toBe("Report chat");
    expect(en["msg.report"]).toBe("Report message");
    expect(en["report.chat"]).toBe("This chat");
    expect(en["report.account"]).toBe("@{h}'s account");
    expect(en["file.type"]).toBe("Use a photo or a short video");
    expect(en["file.size"]).toBe("Story must be under 40 MB");
    expect(en["convo.start"]).toBe("This is the start of your conversation with {name}.");
    expect(en["convo.syncFailed"]).toBe(
      "Sent here, but it couldn't reach the brand's SokoSauti inbox yet.",
    );
  });
});
