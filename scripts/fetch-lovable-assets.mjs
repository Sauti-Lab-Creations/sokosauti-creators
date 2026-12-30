#!/usr/bin/env node
// Brings the media that Lovable hosted into this repository.
//
// Each pointer file src/assets/<name>.asset.json names one file that Lovable
// served at /__l5e/assets-v1/<asset_id>/<filename>. Off Lovable nothing serves
// that address. The same file therefore has to sit at
// public/__l5e/assets-v1/<asset_id>/<filename>: the build copies public/ into
// the Worker's static files, which then answer the same address, and no
// component has to change (the app bar and the sign-in pages show the wordmark
// by its pointer's url).
//
//   node scripts/fetch-lovable-assets.mjs           download what is missing, then verify
//   node scripts/fetch-lovable-assets.mjs --check   verify the files on disk, download nothing
//
// Settings, read from the environment:
//   ASSET_ORIGIN       where to download from. Default: https://creators.sokosauti.com.
//                      It must still serve the Lovable build, so run this before
//                      the DNS cutover (runbook P4.7), or name another address
//                      that still does.
//   ASSET_POINTER_DIR  folder with the *.asset.json pointers. Default: src/assets.
//   ASSET_PUBLIC_DIR   folder the build copies into the static files. Default: public.
//
// A file passes when its length in bytes equals the pointer's "size" and its
// first bytes are those of the pointer's "content_type". A download must also
// answer 200 and name the pointer's type in its Content-Type header (a header
// that names no type, or only application/octet-stream, passes on the bytes).
// A file on disk that passes is left alone, so the script can be run again.
// The exit code is 1 when any pointer's file is missing or wrong, and each one
// is listed with the reason. It is 2 for an option or an ASSET_ORIGIN this
// script does not understand.
//
// After a download: commit the files under public/__l5e/.
import { realpathSync } from "node:fs";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const DEFAULT_ORIGIN = "https://creators.sokosauti.com";
export const DEFAULT_POINTER_DIR = "src/assets";
export const DEFAULT_PUBLIC_DIR = "public";
export const ASSET_PREFIX = "/__l5e/assets-v1/";

/** /__l5e/assets-v1/<uuid>/<plain file name>: nothing that could leave the public folder. */
const POINTER_URL =
  /^\/__l5e\/assets-v1\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const GENERIC_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream"]);

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
const startsWith = (bytes, head) => head.every((byte, i) => bytes[i] === byte);

/** What the first bytes of each known type look like. */
const SIGNATURES = {
  "image/png": (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  "image/jpeg": (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  "image/gif": (b) => ["GIF87a", "GIF89a"].includes(ascii(b, 0, 6)),
  "image/webp": (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  "video/mp4": (b) => ascii(b, 4, 8) === "ftyp",
  "application/pdf": (b) => ascii(b, 0, 5) === "%PDF-",
};

/** The type a file's first bytes show, or "" when they show none of the known ones. */
export function sniffContentType(bytes) {
  for (const [type, matches] of Object.entries(SIGNATURES)) {
    if (bytes.length >= 12 && matches(bytes)) return type;
  }
  const text = ascii(bytes, 0, Math.min(bytes.length, 64)).trimStart().toLowerCase();
  if (text.startsWith("<!doctype html") || text.startsWith("<html")) return "text/html";
  return "";
}

/** Why these bytes are not the pointer's file, or "" when they are. */
export function bytesProblem(pointer, size, head) {
  if (size !== pointer.size) {
    return `wrong size: ${size} bytes, the pointer says ${pointer.size}`;
  }
  // A type this script has no signature for passes on its size alone.
  if (!(pointer.contentType in SIGNATURES)) return "";
  const found = sniffContentType(head);
  if (found === pointer.contentType) return "";
  return `wrong content: the pointer says ${pointer.contentType}, the bytes ${
    found ? `are ${found}` : "are not that"
  }`;
}

/** Reads every pointer. A pointer this script cannot use comes back as a problem. */
export async function readPointers(pointerDir) {
  const names = (await readdir(pointerDir)).filter((n) => n.endsWith(".asset.json")).sort();
  const pointers = [];
  const problems = [];
  for (const name of names) {
    let data;
    try {
      data = JSON.parse(await readFile(path.join(pointerDir, name), "utf8"));
    } catch {
      problems.push({ name, problem: "the pointer is not readable JSON" });
      continue;
    }
    const { url, size, content_type: contentType } = data ?? {};
    if (typeof url !== "string" || !POINTER_URL.test(url)) {
      problems.push({
        name,
        problem: `the pointer's url is not ${ASSET_PREFIX}<asset_id>/<filename>`,
      });
    } else if (!Number.isInteger(size) || size < 0) {
      problems.push({ name, problem: "the pointer has no whole-number size" });
    } else if (typeof contentType !== "string" || !contentType.includes("/")) {
      problems.push({ name, problem: "the pointer has no content_type" });
    } else {
      pointers.push({ name, url, size, contentType: contentType.toLowerCase() });
    }
  }
  return { pointers, problems };
}

/** Where a pointer's file sits on disk: the public folder plus the pointer's url. */
export function destinationFor(publicDir, pointer) {
  const root = path.resolve(publicDir);
  const file = path.resolve(root, ...pointer.url.split("/").filter(Boolean));
  if (!file.startsWith(root + path.sep)) throw new Error(`${pointer.url} leaves ${publicDir}`);
  return file;
}

/** Why the file on disk is not the pointer's file, or "" when it is. */
export async function fileProblem(file, pointer) {
  let info;
  try {
    info = await stat(file);
  } catch {
    return "missing";
  }
  if (!info.isFile()) return "missing";
  const head = new Uint8Array(64);
  const handle = await open(file, "r");
  try {
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    return bytesProblem(pointer, info.size, head.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

/** Downloads one pointer's file and writes it only when it passes. Returns "" or the reason. */
async function download(pointer, origin, file, fetchImpl) {
  const address = origin.replace(/\/+$/, "") + pointer.url;
  let response;
  let bytes;
  try {
    response = await fetchImpl(address, {
      redirect: "follow",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    const cause = error?.cause?.code ?? error?.cause?.message ?? error?.message ?? "no answer";
    return `download failed: ${cause}`;
  }
  if (response.status !== 200) return `download failed: HTTP ${response.status}`;
  const headerType = (response.headers.get("content-type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!GENERIC_TYPES.has(headerType) && headerType !== pointer.contentType) {
    return `wrong content type: the pointer says ${pointer.contentType}, the download says ${headerType}`;
  }
  const problem = bytesProblem(pointer, bytes.length, bytes.subarray(0, 64));
  if (problem) return problem;
  await mkdir(path.dirname(file), { recursive: true });
  const part = `${file}.part`;
  try {
    await writeFile(part, bytes);
    await rename(part, file);
  } finally {
    await rm(part, { force: true });
  }
  return "";
}

/** The type a static file server gives a file, by its name. Only for the note below. */
const TYPE_BY_EXTENSION = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
};

/**
 * Verifies every pointer's file and, unless `check` is set, first downloads
 * the ones that are missing or wrong. Returns the process exit code.
 */
export async function run({
  check = false,
  origin = DEFAULT_ORIGIN,
  pointerDir = DEFAULT_POINTER_DIR,
  publicDir = DEFAULT_PUBLIC_DIR,
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  let read;
  try {
    read = await readPointers(pointerDir);
  } catch {
    log(`No pointer folder at ${pointerDir}.`);
    return 1;
  }
  const { pointers, problems } = read;
  log(
    check
      ? `Checking ${pointers.length + problems.length} pointers from ${pointerDir} against ${publicDir}. Nothing is downloaded.`
      : `Fetching ${pointers.length + problems.length} pointers from ${pointerDir} into ${publicDir}, from ${origin}.`,
  );
  const failed = problems.map(({ name, problem }) => ({ what: name, problem }));
  let downloaded = 0;
  let downloadFailed = false;
  for (const pointer of pointers) {
    const file = destinationFor(publicDir, pointer);
    let problem = await fileProblem(file, pointer);
    if (!problem) {
      log(`  ok        ${pointer.url}`);
      continue;
    }
    if (!check) {
      problem = await download(pointer, origin, file, fetchImpl);
      if (!problem) {
        downloaded += 1;
        log(`  fetched   ${pointer.url} (${pointer.size} bytes, ${pointer.contentType})`);
        continue;
      }
      if (problem.startsWith("download failed")) downloadFailed = true;
    }
    failed.push({ what: pointer.url, problem });
  }
  for (const pointer of pointers) {
    const byName = TYPE_BY_EXTENSION[path.extname(pointer.url).toLowerCase()];
    if (byName && byName !== pointer.contentType) {
      log(
        `  note      ${pointer.url} holds ${pointer.contentType} under a name that is served as ${byName}. Browsers still show it.`,
      );
    }
  }
  const total = pointers.length + problems.length;
  if (failed.length === 0) {
    log(
      `All ${total} files are in place${check ? "" : ` (${downloaded} downloaded, ${total - downloaded} already there)`}.`,
    );
    if (downloaded > 0) log("Commit the files under public/__l5e/.");
    return 0;
  }
  log("");
  log(`${failed.length} of ${total} need attention:`);
  for (const { what, problem } of failed) log(`  - ${what}: ${problem}`);
  if (check) {
    log("Run `bun run assets:fetch` to download them, then commit the files under public/__l5e/.");
  } else if (downloadFailed) {
    log(
      "If the site no longer serves these files, set ASSET_ORIGIN to an address that still serves the Lovable build, " +
        "or save each file by hand at public + the address listed above. Then run `bun run assets:check`.",
    );
  }
  return 1;
}

async function main(args) {
  const known = new Set(["--check", "--help", "-h"]);
  const unknown = args.filter((a) => !known.has(a));
  if (unknown.length > 0 || args.includes("--help") || args.includes("-h")) {
    console.log(
      "Usage: node scripts/fetch-lovable-assets.mjs [--check]\n" +
        "  (no option)  download the files the pointers in src/assets name, into public/__l5e/, and verify them\n" +
        "  --check      verify the files on disk only\n" +
        `Environment: ASSET_ORIGIN (default ${DEFAULT_ORIGIN}), ASSET_POINTER_DIR, ASSET_PUBLIC_DIR`,
    );
    return unknown.length > 0 ? 2 : 0;
  }
  const origin = process.env["ASSET_ORIGIN"] || DEFAULT_ORIGIN;
  if (!/^https?:\/\/[^/\s]+/.test(origin)) {
    console.log(`ASSET_ORIGIN must be an http or https address, not "${origin}".`);
    return 2;
  }
  return run({
    check: args.includes("--check"),
    origin,
    pointerDir: process.env["ASSET_POINTER_DIR"] || DEFAULT_POINTER_DIR,
    publicDir: process.env["ASSET_PUBLIC_DIR"] || DEFAULT_PUBLIC_DIR,
  });
}

/** True when this file is the script that was started, also through a linked folder. */
function startedAsScript() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

// Run only when started as a script, so a test can import the functions.
if (startedAsScript()) {
  process.exitCode = await main(process.argv.slice(2));
}
