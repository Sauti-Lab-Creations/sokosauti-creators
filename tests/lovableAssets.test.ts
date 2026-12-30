import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ORIGIN,
  destinationFor,
  fileProblem,
  readPointers,
  run,
  sniffContentType,
} from "../scripts/fetch-lovable-assets.mjs";

// The media Lovable hosted (src/assets/*.asset.json, served at
// /__l5e/assets-v1/<asset_id>/<filename>) moves into public/__l5e/ so the
// Worker's static files answer the same addresses. The app bar (AppShell.tsx)
// and the sign-in pages (AuthFrame.tsx) show the wordmark by its pointer's url.
// scripts/fetch-lovable-assets.mjs downloads and verifies the files.

type Pointer = { name: string; url: string; size: number; contentType: string };

const POINTERS = "src/assets";
const COPY = "public/__l5e";
const SKIP_REASON =
  "public/__l5e is not in the repository yet. Run `bun run assets:fetch` before the DNS cutover (runbook P4.7), while the site still serves the Lovable build, and commit the files.";

describe("Lovable-hosted media: the pointers", () => {
  it("every pointer in src/assets names one file under /__l5e/assets-v1/", async () => {
    const { pointers, problems } = (await readPointers(POINTERS)) as {
      pointers: Pointer[];
      problems: unknown[];
    };
    expect(problems).toEqual([]);
    const onDisk = readdirSync(POINTERS)
      .filter((n) => n.endsWith(".asset.json"))
      .sort();
    expect(pointers.map((p) => p.name)).toEqual(onDisk);
    expect(pointers.length).toBeGreaterThan(0);
    for (const pointer of pointers) {
      expect(pointer.size, pointer.name).toBeGreaterThan(0);
      const file = path.relative(process.cwd(), destinationFor("public", pointer));
      expect(file.split(path.sep).join("/"), pointer.name).toBe(`public${pointer.url}`);
    }
  });

  it("package.json offers assets:fetch and assets:check", () => {
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(scripts["assets:fetch"]).toBe("node scripts/fetch-lovable-assets.mjs");
    expect(scripts["assets:check"]).toBe("node scripts/fetch-lovable-assets.mjs --check");
  });

  it("downloads from the creators site unless ASSET_ORIGIN names another address", () => {
    expect(DEFAULT_ORIGIN).toBe("https://creators.sokosauti.com");
  });
});

// Said here as well as in the skip note below: the note only shows in the
// verbose test list, this line shows in every run's output.
if (!existsSync(COPY)) {
  console.warn(`SKIPPED, the copy of the Lovable-hosted media is not checked: ${SKIP_REASON}`);
}

describe("Lovable-hosted media: the copy in public/__l5e", () => {
  it("every pointer has its file, with the pointer's size and type", async (ctx) => {
    if (!existsSync(COPY)) ctx.skip(SKIP_REASON);
    const { pointers } = (await readPointers(POINTERS)) as { pointers: Pointer[] };
    const wrong: string[] = [];
    for (const pointer of pointers) {
      const problem = await fileProblem(destinationFor("public", pointer), pointer);
      if (problem) wrong.push(`${pointer.url}: ${problem}`);
    }
    expect(wrong).toEqual([]);
  });
});

// ------------------------------------------------------------------ the script

const png = (size: number) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(size - 8, 1),
  ]);
const jpeg = (size: number) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4, 2)]);
const mp4 = (size: number) =>
  Buffer.concat([
    Buffer.from([0, 0, 0, 0x18]),
    Buffer.from("ftypmp42"),
    Buffer.alloc(size - 12, 3),
  ]);

const ID = {
  wordmark: "11111111-1111-4111-8111-111111111111",
  logo: "22222222-2222-4222-8222-222222222222",
  video: "33333333-3333-4333-8333-333333333333",
};
const URLS = {
  wordmark: `/__l5e/assets-v1/${ID.wordmark}/wordmark.png`,
  // A JPEG under a .png name: the pointer's type decides, not the name.
  logo: `/__l5e/assets-v1/${ID.logo}/logo.png`,
  video: `/__l5e/assets-v1/${ID.video}/clip-v2.mp4`,
};
const GOOD = {
  [URLS.wordmark]: { type: "image/png", body: png(70) },
  [URLS.logo]: { type: "image/jpeg", body: jpeg(512) },
  [URLS.video]: { type: "video/mp4", body: mp4(4096) },
};

type Answer = { status?: number; type?: string; body: Buffer; redirectTo?: string };

describe("scripts/fetch-lovable-assets.mjs", () => {
  let server: Server;
  let origin = "";
  let root = "";
  let pointerDir = "";
  let publicDir = "";
  let answers: Record<string, Answer> = {};
  let hits: string[] = [];
  let lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const said = () => lines.join("\n");

  const writePointer = (name: string, url: unknown, size: unknown, contentType: unknown) =>
    writeFileSync(
      path.join(pointerDir, `${name}.asset.json`),
      JSON.stringify({ version: 1, url, size, content_type: contentType }),
    );
  const onDisk = (url: string) => path.join(publicDir, ...url.split("/").filter(Boolean));
  const fetchAll = () => run({ origin, pointerDir, publicDir, log });
  const checkAll = () => run({ check: true, origin, pointerDir, publicDir, log });

  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(req.url ?? "");
      const answer = answers[req.url ?? ""];
      if (!answer) {
        res.writeHead(404, { "content-type": "text/html" });
        res.end("<!doctype html><title>Not found</title>");
        return;
      }
      if (answer.redirectTo) {
        res.writeHead(302, { location: answer.redirectTo });
        res.end();
        return;
      }
      res.writeHead(answer.status ?? 200, answer.type ? { "content-type": answer.type } : {});
      res.end(answer.body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = mkdtempSync(path.join(tmpdir(), "lovable-assets-"));
    pointerDir = path.join(root, "pointers");
    publicDir = path.join(root, "public");
    mkdirSync(pointerDir);
    mkdirSync(publicDir);
    writePointer("wordmark.png", URLS.wordmark, 70, "image/png");
    writePointer("logo.png", URLS.logo, 512, "image/jpeg");
    writePointer("clip-v2.mp4", URLS.video, 4096, "video/mp4");
    answers = { ...GOOD };
    hits = [];
    lines = [];
  });

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it("--check lists every missing file, fails and downloads nothing", async () => {
    expect(await checkAll()).toBe(1);
    expect(said()).toContain("3 of 3 need attention:");
    for (const url of Object.values(URLS)) expect(said()).toContain(`- ${url}: missing`);
    expect(said()).toContain("Run `bun run assets:fetch` to download them");
    expect(hits).toEqual([]);
    expect(readdirSync(publicDir)).toEqual([]);
  });

  it("downloads each file to public + the pointer's url, then a second run downloads nothing", async () => {
    expect(await fetchAll()).toBe(0);
    expect(hits.sort()).toEqual(Object.values(URLS).sort());
    for (const [url, { body }] of Object.entries(GOOD)) {
      expect(readFileSync(onDisk(url)).equals(body), url).toBe(true);
      expect(readdirSync(path.dirname(onDisk(url)))).toEqual([path.basename(url)]);
    }
    expect(said()).toContain("All 3 files are in place (3 downloaded, 0 already there).");
    expect(said()).toContain("Commit the files under public/__l5e/.");

    hits = [];
    lines = [];
    expect(await fetchAll()).toBe(0);
    expect(hits).toEqual([]);
    expect(said()).toContain("All 3 files are in place (0 downloaded, 3 already there).");
    expect(said()).not.toContain("Commit the files");
    expect(await checkAll()).toBe(0);
    expect(hits).toEqual([]);
  });

  it("downloads a file again when the one on disk has the wrong size", async () => {
    expect(await fetchAll()).toBe(0);
    truncateSync(onDisk(URLS.video), 100);
    lines = [];
    expect(await checkAll()).toBe(1);
    expect(said()).toContain(`- ${URLS.video}: wrong size: 100 bytes, the pointer says 4096`);
    hits = [];
    expect(await fetchAll()).toBe(0);
    expect(hits).toEqual([URLS.video]);
    expect(readFileSync(onDisk(URLS.video)).equals(GOOD[URLS.video]!.body)).toBe(true);
  });

  it("--check refuses a file of the right size that is not the pointer's type", async () => {
    mkdirSync(path.dirname(onDisk(URLS.wordmark)), { recursive: true });
    const page = Buffer.from("<!doctype html><title>This page didn't load</title>");
    writeFileSync(onDisk(URLS.wordmark), Buffer.concat([page, Buffer.alloc(70 - page.length, 32)]));
    expect(await checkAll()).toBe(1);
    expect(said()).toContain(
      `- ${URLS.wordmark}: wrong content: the pointer says image/png, the bytes are text/html`,
    );
  });

  it("does not save a download that is not the pointer's file", async () => {
    const page = Buffer.from("<!doctype html><title>This page didn't load</title>");
    const cases: Array<[string, Answer, string]> = [
      [
        "an error page",
        { type: "text/html; charset=utf-8", body: page },
        "wrong content type: the pointer says image/png, the download says text/html",
      ],
      [
        "another image type",
        { type: "image/webp", body: png(70) },
        "wrong content type: the pointer says image/png, the download says image/webp",
      ],
      [
        "the wrong length",
        { type: "image/png", body: png(69) },
        "wrong size: 69 bytes, the pointer says 70",
      ],
      [
        "the wrong bytes",
        { type: "image/png", body: jpeg(70) },
        "wrong content: the pointer says image/png, the bytes are image/jpeg",
      ],
      [
        "a page with no type named",
        { body: Buffer.concat([page, Buffer.alloc(70 - page.length, 32)]) },
        "wrong content: the pointer says image/png, the bytes are text/html",
      ],
      ["a refusal", { status: 403, type: "image/png", body: png(70) }, "download failed: HTTP 403"],
    ];
    for (const [what, answer, reason] of cases) {
      answers = { ...GOOD, [URLS.wordmark]: answer };
      lines = [];
      expect(await fetchAll(), what).toBe(1);
      expect(said(), what).toContain(`1 of 3 need attention:\n  - ${URLS.wordmark}: ${reason}`);
      const folder = path.dirname(onDisk(URLS.wordmark));
      expect(existsSync(folder) ? readdirSync(folder) : [], what).toEqual([]);
    }
    delete answers[URLS.wordmark];
    lines = [];
    expect(await fetchAll()).toBe(1);
    expect(said()).toContain(`- ${URLS.wordmark}: download failed: HTTP 404`);
    expect(said()).toContain("ASSET_ORIGIN");
  });

  it("says so when the address does not answer at all", async () => {
    lines = [];
    // Port 9 (discard) on this machine: nothing listens there.
    expect(await run({ origin: "http://127.0.0.1:9", pointerDir, publicDir, log })).toBe(1);
    expect(said()).toContain("3 of 3 need attention:");
    expect(said()).toMatch(new RegExp(`- ${URLS.wordmark}: download failed: \\S+`));
    expect(said()).toContain("ASSET_ORIGIN");
    expect(readdirSync(publicDir)).toEqual([]);
  });

  it("follows a redirect to where the file is kept", async () => {
    const kept = "/kept/elsewhere/wordmark";
    answers = {
      ...GOOD,
      [URLS.wordmark]: { redirectTo: kept, body: Buffer.alloc(0) },
      [kept]: { type: "image/png", body: png(70) },
    };
    expect(await fetchAll()).toBe(0);
    expect(hits).toContain(kept);
    expect(readFileSync(onDisk(URLS.wordmark)).equals(png(70))).toBe(true);
  });

  it("accepts a download that names no type when the bytes are right", async () => {
    answers = {
      ...GOOD,
      [URLS.wordmark]: { type: "application/octet-stream", body: png(70) },
      [URLS.video]: { body: mp4(4096) },
    };
    expect(await fetchAll()).toBe(0);
    expect(readFileSync(onDisk(URLS.wordmark)).equals(png(70))).toBe(true);
  });

  it("refuses a pointer that points outside the asset folder or lacks a size or type", async () => {
    writePointer("escape", "/__l5e/assets-v1/../../../outside.png", 70, "image/png");
    writePointer("elsewhere", "https://evil.example/__l5e/assets-v1/x.png", 70, "image/png");
    writePointer("nosize", `/__l5e/assets-v1/${ID.wordmark}/a.png`, "70", "image/png");
    writePointer("notype", `/__l5e/assets-v1/${ID.wordmark}/b.png`, 70, null);
    writeFileSync(path.join(pointerDir, "broken.asset.json"), "{ not json");
    expect(await fetchAll()).toBe(1);
    expect(said()).toContain("5 of 8 need attention:");
    expect(said()).toContain(
      "- escape.asset.json: the pointer's url is not /__l5e/assets-v1/<asset_id>/<filename>",
    );
    expect(said()).toContain("- elsewhere.asset.json: the pointer's url is not");
    expect(said()).toContain("- nosize.asset.json: the pointer has no whole-number size");
    expect(said()).toContain("- notype.asset.json: the pointer has no content_type");
    expect(said()).toContain("- broken.asset.json: the pointer is not readable JSON");
    expect(hits.sort()).toEqual(Object.values(URLS).sort());
    expect(existsSync(path.join(root, "outside.png"))).toBe(false);
  });

  it("fails with a clear line when the pointer folder is not there", async () => {
    expect(await run({ check: true, pointerDir: path.join(root, "nowhere"), publicDir, log })).toBe(
      1,
    );
    expect(said()).toContain("No pointer folder at");
  });

  it("says when a file's name and its content type disagree", async () => {
    expect(await fetchAll()).toBe(0);
    expect(said()).toContain(
      `note      ${URLS.logo} holds image/jpeg under a name that is served as image/png.`,
    );
  });

  it("knows the first bytes of the types the pointers use", () => {
    expect(sniffContentType(png(70))).toBe("image/png");
    expect(sniffContentType(jpeg(70))).toBe("image/jpeg");
    expect(sniffContentType(mp4(70))).toBe("video/mp4");
    expect(sniffContentType(Buffer.from("  <!DOCTYPE html><html>"))).toBe("text/html");
    expect(sniffContentType(Buffer.alloc(70, 7))).toBe("");
  });

  it("runs from the command line with the exit codes the runbook relies on", async () => {
    const cli = (
      args: string[],
      env: Record<string, string>,
      script = "scripts/fetch-lovable-assets.mjs",
    ) =>
      new Promise<{ code: number; out: string }>((resolve) => {
        execFile(
          process.execPath,
          [script, ...args],
          {
            env: {
              ...process.env,
              ASSET_POINTER_DIR: pointerDir,
              ASSET_PUBLIC_DIR: publicDir,
              ...env,
            },
          },
          (error, stdout, stderr) =>
            resolve({
              code: error ? Number((error as { code?: number }).code ?? 1) : 0,
              out: `${stdout}${stderr}`,
            }),
        );
      });
    const missing = await cli(["--check"], { ASSET_ORIGIN: origin });
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("3 of 3 need attention:");
    expect(hits).toEqual([]);

    const fetched = await cli([], { ASSET_ORIGIN: `${origin}/` });
    expect(fetched.out).toContain("All 3 files are in place (3 downloaded, 0 already there).");
    expect(fetched.code).toBe(0);
    expect((await cli(["--check"], {})).code).toBe(0);

    expect((await cli(["--bogus"], {})).code).toBe(2);
    expect((await cli([], { ASSET_ORIGIN: "creators.sokosauti.com" })).code).toBe(2);
    expect((await cli(["--help"], {})).code).toBe(0);

    // Started through a linked folder it still runs: it must never do nothing and exit 0.
    const linked = path.join(root, "linked-scripts");
    symlinkSync(path.resolve("scripts"), linked, "dir");
    rmSync(publicDir, { recursive: true, force: true });
    mkdirSync(publicDir);
    const throughLink = await cli(["--check"], {}, path.join(linked, "fetch-lovable-assets.mjs"));
    expect(throughLink.out).toContain("3 of 3 need attention:");
    expect(throughLink.code).toBe(1);
  });
});
