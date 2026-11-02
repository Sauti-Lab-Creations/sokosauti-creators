// Reading a pick (spec 4.1 and 4.5): the shared sniffer on real byte headers, and every row of
// the phone-side validation table run through inspectFile with a fake browser.
import { describe, expect, it } from "vitest";
import { classify, inspectFile, type InspectEnv } from "../../src/lib/create/inspect";
import { pickNoteText, rejectionCopy, validatePicked } from "../../src/lib/create/validatePicked";
import { MAX_GIF_BYTES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "../../src/lib/media/limits";
import { is3gp, isAvi, isMatroska, sniffMime } from "../../src/lib/media/sniff";

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
/** A file header padded to 64 bytes, as the phone and the server read it. */
const head = (...parts: Array<number[] | string>) => {
  const bytes = parts.flatMap((p) => (typeof p === "string" ? ascii(p) : p));
  const out = new Uint8Array(64);
  out.set(bytes.slice(0, 64));
  return out;
};
const ftyp = (major: string, ...compatible: string[]) =>
  head([0, 0, 0, 0x18], "ftyp", major, [0, 0, 2, 0], ...compatible);
const ebml = (docType: string) =>
  head(
    [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01],
    [0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x80 | docType.length],
    docType,
    [0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02],
  );

const FIXTURES = {
  JPEG: head([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], "JFIF", [0, 1, 1, 0]),
  PNG: head([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d], "IHDR"),
  GIF: head("GIF89a", [1, 0, 1, 0, 0, 0, 0]),
  WebP: head("RIFF", [0x24, 0, 0, 0], "WEBP", "VP8 "),
  HEIC: ftyp("mif1", "mif1", "heic"),
  MP4: ftyp("isom", "isom", "iso2", "avc1", "mp41"),
  MOV: head([0, 0, 0, 0x14], "ftyp", "qt  ", [0, 0, 0, 0], "qt  "),
  WebM: ebml("webm"),
  MKV: ebml("matroska"),
  "3GP": ftyp("3gp4", "isom", "3gp4"),
  "3G2": ftyp("3g2a", "3g2a"),
  AVI: head("RIFF", [0x24, 0, 0, 0], "AVI ", "LIST"),
  SVG: head('<svg xmlns="http://www.w3.org/2000/svg">'),
};

describe("the shared sniffer (src/lib/media/sniff.ts)", () => {
  it.each([
    ["JPEG", "image/jpeg"],
    ["PNG", "image/png"],
    ["GIF", "image/gif"],
    ["WebP", "image/webp"],
    ["HEIC", "image/heic"],
    ["MP4", "video/mp4"],
    ["MOV", "video/quicktime"],
    ["WebM", "video/webm"],
    // Any EBML file reads as WebM; isMatroska tells an MKV apart.
    ["MKV", "video/webm"],
    ["3GP", null],
    ["AVI", null],
    ["SVG", null],
  ] as const)("%s sniffs as %s", (name, mime) => {
    expect(sniffMime(FIXTURES[name])).toBe(mime);
  });

  it("finds Matroska by its EBML DocType, and not WebM", () => {
    expect(isMatroska(FIXTURES.MKV)).toBe(true);
    expect(isMatroska(FIXTURES.WebM)).toBe(false);
    expect(isMatroska(FIXTURES.MP4)).toBe(false);
  });

  it("finds 3GP and 3G2 by their ftyp brand", () => {
    expect(is3gp(FIXTURES["3GP"])).toBe(true);
    expect(is3gp(FIXTURES["3G2"])).toBe(true);
    expect(is3gp(FIXTURES.MP4)).toBe(false);
    expect(is3gp(FIXTURES.HEIC)).toBe(false);
  });

  it("finds AVI", () => {
    expect(isAvi(FIXTURES.AVI)).toBe(true);
    expect(isAvi(FIXTURES.WebP)).toBe(false);
  });

  it("too few bytes are nothing", () => {
    expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

describe("classify (4.1)", () => {
  it("rejects 3GP, Matroska and AVI by bytes or by extension", () => {
    expect(classify(FIXTURES["3GP"], "clip.mp4", "video/mp4")).toEqual({
      cls: "rejected",
      reason: "format",
      ext: "3GP",
    });
    expect(classify(FIXTURES.MP4, "clip.3gp", "video/3gpp")).toMatchObject({ ext: "3GP" });
    expect(classify(FIXTURES.MKV, "clip.webm", "video/webm")).toMatchObject({ ext: "MKV" });
    expect(classify(FIXTURES.WebM, "clip.MKV", "video/x-matroska")).toMatchObject({ ext: "MKV" });
    expect(classify(FIXTURES.AVI, "clip.avi", "video/avi")).toMatchObject({ ext: "AVI" });
  });

  it("classifies by bytes, not by the type the phone claims", () => {
    expect(classify(FIXTURES.MP4, "x.jpg", "image/jpeg")).toEqual({
      cls: "video",
      mime: "video/mp4",
    });
    expect(classify(FIXTURES.HEIC, "x.heic", "")).toEqual({ cls: "image", mime: "image/heic" });
  });

  it("unknown bytes are a photo only if the phone can decode them; else rejected", () => {
    expect(classify(FIXTURES.SVG, "x.bmp", "image/bmp")).toEqual({ cls: "probeImage" });
    expect(classify(FIXTURES.SVG, "x.svg", "text/html")).toEqual({
      cls: "rejected",
      reason: "unknown",
    });
  });
});

type FakeFile = { name: string; type: string; size: number; head: Uint8Array };

function fakeFile(name: string, type: string, size: number, bytes: Uint8Array): File {
  return { name, type, size, head: bytes } as unknown as File;
}

/** A browser that reads the header, decodes or probes as told. */
function env(
  opts: {
    readThrows?: string;
    decode?: "ok" | "throw" | "notReadable";
    probe?: { duration: number | null; width?: number; previewable?: boolean } | "throw";
  } = {},
): InspectEnv {
  return {
    async readHead(file) {
      if (opts.readThrows) {
        const e = new Error("read failed");
        e.name = opts.readThrows;
        throw e;
      }
      return (file as unknown as FakeFile).head;
    },
    async decodeImage() {
      if (opts.decode === "throw") throw new Error("decode failed");
      if (opts.decode === "notReadable") {
        const e = new Error("gone");
        e.name = "NotReadableError";
        throw e;
      }
      return { width: 3024, height: 4032, preview: new Blob(["jpeg"]) };
    },
    async probeVideo() {
      if (opts.probe === "throw") throw new Error("probe failed");
      const p = opts.probe ?? { duration: 47 };
      return {
        duration: p.duration,
        width: p.width ?? 1080,
        height: 1920,
        previewable: p.previewable ?? true,
      };
    },
    objectUrl: () => "blob:local",
  };
}

// Sizes are shown in decimal megabytes, as Android counts them.
const MB = 1_000_000;

describe("the validation table (4.5)", () => {
  // [case, file, browser, the rejection's card title (or null when the file is usable)]
  const table: Array<[string, File, InspectEnv, string | null]> = [
    [
      "unknown file",
      fakeFile("doc.pdf", "application/pdf", 10_000, head("%PDF-1.7")),
      env(),
      "SokoSauti can't use this file",
    ],
    [
      "MKV",
      fakeFile("clip.mkv", "video/x-matroska", 10 * MB, FIXTURES.MKV),
      env(),
      "This video format (MKV) isn't supported yet",
    ],
    [
      "3GP",
      fakeFile("clip.3gp", "video/3gpp", 10 * MB, FIXTURES["3GP"]),
      env(),
      "This video format (3GP) isn't supported yet",
    ],
    [
      "AVI",
      fakeFile("clip.avi", "video/avi", 10 * MB, FIXTURES.AVI),
      env(),
      "This video format (AVI) isn't supported yet",
    ],
    [
      "HEIC the phone can't decode",
      fakeFile("IMG_1.HEIC", "image/heic", 3 * MB, FIXTURES.HEIC),
      env({ decode: "throw" }),
      "This photo is in HEIC format",
    ],
    [
      "video over the limit",
      fakeFile("long.mp4", "video/mp4", 734 * MB, FIXTURES.MP4),
      env(),
      "This video is too large (734 MB)",
    ],
    [
      "photo the phone can't decode",
      fakeFile("huge.jpg", "image/jpeg", 20 * MB, FIXTURES.JPEG),
      env({ decode: "throw" }),
      "This photo is too large to open on this phone",
    ],
    [
      "video under a second",
      fakeFile("blink.mp4", "video/mp4", MB, FIXTURES.MP4),
      env({ probe: { duration: 0.6 } }),
      "This video is too short",
    ],
    [
      "empty file",
      fakeFile("x.jpg", "image/jpeg", 0, FIXTURES.JPEG),
      env(),
      "We couldn't open this file",
    ],
    [
      "stale content-URI handle",
      fakeFile("x.jpg", "image/jpeg", MB, FIXTURES.JPEG),
      env({ readThrows: "NotReadableError" }),
      "We couldn't open this file",
    ],
    [
      "GIF over 8 MB",
      fakeFile("big.gif", "image/gif", MAX_GIF_BYTES + 1, FIXTURES.GIF),
      env(),
      "This GIF is too large",
    ],
    ["GIF up to 8 MB", fakeFile("ok.gif", "image/gif", MAX_GIF_BYTES, FIXTURES.GIF), env(), null],
    ["HEIC that decodes", fakeFile("IMG_2.HEIC", "", 3 * MB, FIXTURES.HEIC), env(), null],
    ["MP4", fakeFile("clip.mp4", "video/mp4", 38 * MB, FIXTURES.MP4), env(), null],
    ["MOV", fakeFile("clip.mov", "video/quicktime", 38 * MB, FIXTURES.MOV), env(), null],
    ["WebM", fakeFile("clip.webm", "video/webm", 38 * MB, FIXTURES.WebM), env(), null],
  ];

  it.each(table)("%s", async (_name, file, browser, title) => {
    const out = await inspectFile(file, browser, 760);
    if (title === null) {
      expect(out.ok).toBe(true);
      return;
    }
    if (out.ok) throw new Error("expected a rejection");
    expect(rejectionCopy(out.rejection).title).toBe(title);
  });

  it("the video limit is 500 MB as before (500 MiB), shared with the server", () => {
    expect(MAX_VIDEO_BYTES).toBe(500 * 1024 * 1024);
    // Images keep their binary 25 MiB (their copy is fixed text, and only GIFs come close).
    expect(MAX_IMAGE_BYTES).toBe(25 * 1024 * 1024);
    const big = { reason: "bigVideo", bytes: 734 * MB } as const;
    expect(rejectionCopy(big).body).toBe(
      "The limit is 500 MB. Export it at 1080p in your editor, then choose it again.",
    );
  });

  it("a GIF is kept as it is; a decoded HEIC is re-encoded at post time", async () => {
    const gif = await inspectFile(fakeFile("a.gif", "image/gif", MB, FIXTURES.GIF), env(), 760);
    const heic = await inspectFile(fakeFile("a.heic", "", MB, FIXTURES.HEIC), env(), 760);
    expect(gif).toMatchObject({ ok: true, media: { type: "photo", gif: true, mime: "image/gif" } });
    expect(heic).toMatchObject({ ok: true, media: { type: "photo", gif: false } });
  });

  it("a video the phone can't read in time opens as a Video on Home (stored Reel), no preview", async () => {
    const out = await inspectFile(
      fakeFile("hevc.mp4", "video/mp4", 38 * MB, FIXTURES.MP4),
      env({ probe: "throw" }),
      760,
    );
    expect(out).toMatchObject({
      ok: true,
      media: { type: "video", duration: null, previewable: false },
    });
    if (!out.ok) return;
    expect(validatePicked([out], { intent: "upload", collab: null })).toMatchObject({
      status: "ok",
      kind: "Reel",
    });
  });

  it("some files rejected is a note naming the first reason", async () => {
    const browser = env({ decode: "throw" });
    const heics = await Promise.all(
      [1, 2].map((i) =>
        inspectFile(fakeFile(`h${i}.heic`, "image/heic", MB, FIXTURES.HEIC), browser, 760),
      ),
    );
    const good = await inspectFile(fakeFile("a.jpg", "image/jpeg", MB, FIXTURES.JPEG), env(), 760);
    const out = validatePicked([...heics, good], { intent: "upload", collab: null });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.notes.map(pickNoteText)).toEqual(["2 files couldn't be used (HEIC)."]);
    const one = validatePicked([heics[0], good], { intent: "upload", collab: null });
    if (one.status !== "ok") throw new Error(one.status);
    expect(one.notes.map(pickNoteText)).toEqual(["One file couldn't be used (HEIC)."]);
  });

  it("every file rejected is a card with the first reason", async () => {
    const mkv = await inspectFile(fakeFile("a.mkv", "", MB, FIXTURES.MKV), env(), 760);
    expect(validatePicked([mkv], { intent: "upload", collab: null })).toEqual({
      status: "rejected",
      card: { reason: "format", ext: "MKV" },
    });
  });
});
