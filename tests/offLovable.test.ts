import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { brokeredPreviewStorage } from "@/integrations/supabase/previewAuthStorage";
import { NEEDS_PORTING } from "../scripts/blast-needs-porting.mjs";

// The app runs on its own Supabase project and Cloudflare Worker. These pins keep the parts
// that still depended on Lovable from coming back: its setting names, its packages, its
// connector gateway, and its host in the README. What is left on purpose is named here too.

const read = (file: string) => readFileSync(file, "utf8");

/** Every file under a folder, as repository paths. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.posix.join(entry.parentPath.split(path.sep).join("/"), entry.name));
}

const SOURCE = filesUnder("src").filter((file) => /\.(?:ts|tsx|css)$/.test(file));
const WORKFLOWS = filesUnder(".github/workflows");
const CONFIG = [
  "drizzle.config.ts",
  "vite.config.ts",
  "vitest.config.ts",
  "wrangler.jsonc",
  "package.json",
  "bunfig.toml",
  "tsconfig.json",
  "eslint.config.js",
  ...WORKFLOWS,
];

const LOVABLE_SETTING = /LOVABLE_[A-Z0-9_]+/;
const LOVABLE_PACKAGE = /@lovable\.dev\//;
const LOVABLE_GATEWAY = /connector-gateway\.lovable\.dev/;
const LOVABLE_HOST =
  /lovable\.(?:dev|app)|lovableproject(?:-dev)?\.com|gptengineer\.(?:run|app)|gpt-eng\.com/;
const PREVIEW_STORAGE = "src/integrations/supabase/previewAuthStorage.ts";

describe("off Lovable: settings, packages and hosts", () => {
  it("finds the files it checks", () => {
    expect(SOURCE.length).toBeGreaterThan(100);
    expect(SOURCE).toContain(PREVIEW_STORAGE);
    expect(WORKFLOWS).toContain(".github/workflows/deploy.yml");
    for (const file of CONFIG) expect(existsSync(file), file).toBe(true);
  });

  it("reads no setting with a Lovable name", () => {
    const naming = [...SOURCE, ...CONFIG].filter((file) => LOVABLE_SETTING.test(read(file)));
    expect(naming).toEqual([]);
  });

  it("installs no Lovable package and exempts none from the release-age wait", () => {
    const pkg = JSON.parse(read("package.json")) as Record<string, Record<string, string>>;
    const names = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
      .flatMap((group) => Object.keys(pkg[group] ?? {}))
      .filter((name) => name.startsWith("@lovable.dev/"));
    expect(names).toEqual([]);
    for (const file of ["bun.lock", "package-lock.json", "bunfig.toml"]) {
      expect(LOVABLE_PACKAGE.test(read(file)), file).toBe(false);
    }
  });

  it("imports no Lovable package and calls no Lovable gateway from the app's code", () => {
    const importing = SOURCE.filter((file) =>
      /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']@lovable\.dev\//.test(read(file)),
    );
    expect(importing).toEqual([]);
    expect(SOURCE.filter((file) => LOVABLE_GATEWAY.test(read(file)))).toEqual([]);
  });

  it("names a Lovable host in one file only, the preview sign-in storage", () => {
    // That file talks to the Lovable editor only on a Lovable preview address, inside the
    // editor's frame. The tests below show it is plain browser storage everywhere else.
    expect(SOURCE.filter((file) => LOVABLE_HOST.test(read(file)))).toEqual([PREVIEW_STORAGE]);
  });

  it("no longer tells the operator to fix a missing setting in Lovable Cloud", () => {
    expect(SOURCE.filter((file) => /lovable cloud/i.test(read(file)))).toEqual([]);
    for (const file of ["auth-middleware.ts", "client.server.ts", "client.ts"]) {
      const text = read(path.posix.join("src/integrations/supabase", file));
      expect(text, file).toContain("Missing Supabase environment variable(s): ");
      expect(text, file).toContain("Worker secrets (.dev.vars for a local Worker).`;");
    }
  });

  it("says in the README where the app is hosted now", () => {
    const readme = read("README.md");
    expect(readme).toContain("**Live app**: https://creators.sokosauti.com");
    expect(readme).toContain(".github/workflows/deploy.yml");
    expect(readme).not.toMatch(/lovable\.app|lovable\.dev\/projects|Build with Lovable/i);
  });
});

describe("off Lovable: drizzle-kit's database address", () => {
  const NAMES = ["DATABASE_URL", "LOVABLE_DB_MIGRATION_URL"] as const;
  const before = new Map<string, string | undefined>(NAMES.map((n) => [n, process.env[n]]));

  afterEach(() => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  async function load(env: Partial<Record<(typeof NAMES)[number], string>>) {
    for (const name of NAMES) delete process.env[name];
    Object.assign(process.env, env);
    vi.resetModules();
    const config = (await import("../drizzle.config")).default as {
      dialect: string;
      schema: string;
      out: string;
      dbCredentials: { url: string };
    };
    return config;
  }

  it("is read from DATABASE_URL", async () => {
    const address = "postgres://someone@db.example.test:5432/app";
    expect((await load({ DATABASE_URL: address })).dbCredentials.url).toBe(address);
  });

  it("is empty when nothing is set, so the commands that need no database still load", async () => {
    const config = await load({});
    expect(config.dbCredentials.url).toBe("");
    expect(config).toMatchObject({
      dialect: "postgresql",
      schema: "./drizzle/schema.ts",
      out: "./drizzle/migrations",
    });
  });

  it("is no longer read from the Lovable name", async () => {
    const config = await load({ LOVABLE_DB_MIGRATION_URL: "postgres://old@db.example.test/app" });
    expect(config.dbCredentials.url).toBe("");
  });
});

// The four announcement scripts sent through Lovable's Gmail connector. They are switched off
// until someone ports them (scripts/blast-needs-porting.mjs says what a port has to settle).
// The rule: a script that still names the connector must stop before it does anything.
describe("off Lovable: the announcement scripts", () => {
  const STOP = "stopUntilPorted(import.meta.url);";
  const gatewayScripts = readdirSync("scripts")
    .filter((name) => name.endsWith(".mjs") && name !== "blast-needs-porting.mjs")
    .filter((name) => {
      const text = read(path.join("scripts", name));
      return LOVABLE_GATEWAY.test(text) || LOVABLE_SETTING.test(text);
    })
    .sort();

  /** Runs a script the way an operator would, with every old setting present but made up. */
  function start(name: string, args: string[] = []) {
    return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        [path.join("scripts", name), ...args],
        {
          env: {
            PATH: process.env.PATH ?? "",
            // Port 9 on this machine: nothing answers there.
            SUPABASE_URL: "http://127.0.0.1:9",
            SUPABASE_SERVICE_ROLE_KEY: "made-up",
            LOVABLE_API_KEY: "made-up",
            GOOGLE_MAIL_API_KEY: "made-up",
            TEST_TO: "nobody@example.test",
          },
          timeout: 30_000,
        },
        (error, stdout, stderr) => {
          const code = error ? (typeof error.code === "number" ? error.code : null) : 0;
          resolve({ code, stdout, stderr });
        },
      );
    });
  }

  it("are the four that were not ported", () => {
    expect(gatewayScripts).toEqual([
      "blast-update.mjs",
      "collab-payout-update-blast.mjs",
      "creator-ratecard-blast.mjs",
      "creator-update-blast.mjs",
    ]);
  });

  it.each(gatewayScripts)("%s has the stop as its first statement", (name) => {
    const statements = read(path.join("scripts", name))
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("//") && !line.startsWith("import "));
    expect(statements[0]).toBe(STOP);
    expect(read(path.join("scripts", name))).toContain(
      'import { stopUntilPorted } from "./blast-needs-porting.mjs";',
    );
  });

  it.each(gatewayScripts)(
    "%s stops with the reason and sends nothing",
    async (name) => {
      for (const args of [[], ["--dry-run"], ["--draft"]]) {
        const result = await start(name, args);
        expect(result.code, args.join(" ")).toBe(1);
        expect(result.stdout, args.join(" ")).toBe("");
        expect(result.stderr, args.join(" ")).toBe(
          `${name} is switched off. Nothing was sent.\n${NEEDS_PORTING}\n`,
        );
      }
    },
    60_000,
  );

  it("says what a port has to settle, in plain words", () => {
    expect(NEEDS_PORTING).toContain("needs porting");
    expect(NEEDS_PORTING).toContain("From address on a verified domain");
    expect(NEEDS_PORTING).toContain("suppressed_emails");
    expect(NEEDS_PORTING).toContain("dry run as the default");
    expect(NEEDS_PORTING).not.toMatch(/[\u2013\u2014]/);
  });
});

// src/integrations/supabase/previewAuthStorage.ts stays as Lovable wrote it. On a Lovable
// preview address, inside the editor's frame, it shares the sign-in with the editor. Everywhere
// else it is the browser's own storage, which is what Supabase would use anyway.
describe("off Lovable: the preview sign-in storage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function browser(hostname: string, framed: boolean) {
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() };
    const parent = { postMessage: vi.fn() };
    const win: Record<string, unknown> = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    win.parent = framed ? parent : win;
    const embedder = "https://embedder.example.test";
    vi.stubGlobal("window", win);
    vi.stubGlobal("location", { hostname, ancestorOrigins: framed ? [embedder] : [] });
    vi.stubGlobal("document", { referrer: framed ? `${embedder}/page` : "" });
    vi.stubGlobal("localStorage", storage);
    return { storage, parent, win };
  }

  const OUR_HOSTS = [
    "creators.sokosauti.com",
    "sokosauti-creators.example.workers.dev",
    "localhost",
    "127.0.0.1",
    // Names that only look like a Lovable address.
    "lovable.app.example.test",
    "notlovable.app",
  ];

  it.each(OUR_HOSTS)("is the browser's own storage on %s, framed or not", (hostname) => {
    for (const framed of [false, true]) {
      const { storage, parent, win } = browser(hostname, framed);
      expect(brokeredPreviewStorage(), `framed=${framed}`).toBe(storage);
      expect(parent.postMessage).not.toHaveBeenCalled();
      expect(win.addEventListener).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    }
  });

  it("is left to Supabase on the server, where there is no window", () => {
    expect(typeof window).toBe("undefined");
    expect(brokeredPreviewStorage()).toBeUndefined();
  });

  it("is nothing when the browser blocks storage, so the session stays in memory", () => {
    browser("creators.sokosauti.com", false);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
    });
    expect(brokeredPreviewStorage()).toBeUndefined();
  });

  it("only talks to the editor on a Lovable preview address inside a frame", async () => {
    // The check above would also pass if the function never brokered. This shows it can.
    const preview = "id-preview--00000000-0000-4000-8000-000000000000.lovable.app";
    const alone = browser(preview, false);
    expect(brokeredPreviewStorage()).toBe(alone.storage);
    vi.unstubAllGlobals();

    vi.useFakeTimers();
    try {
      const { storage, parent } = browser(preview, true);
      const brokered = brokeredPreviewStorage();
      expect(brokered).not.toBe(storage);
      const pending = Promise.resolve(brokered?.removeItem("key"));
      expect(parent.postMessage).toHaveBeenCalledTimes(1);
      expect(parent.postMessage.mock.calls[0][1]).toBe("https://lovable.dev");
      await vi.advanceTimersByTimeAsync(2_500);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
});
