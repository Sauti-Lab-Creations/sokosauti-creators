// A photo's size from its file header (create-v3 2.7), read without decoding it: JPEG (SOF and the
// EXIF orientation), PNG (IHDR and an eXIf orientation) and WebP (VP8, VP8L, VP8X). The size is after orientation, the
// way `createImageBitmap(file, { imageOrientation: "from-image" })` hands it over, so a preview can
// be decoded straight at its display size instead of a 50 MP bitmap. Null when the header can't
// be read: the caller then decodes the whole photo, as before. Pure (tests/create/imageHeader.test.ts).

/** How much of the file is read for its header: EXIF with a thumbnail fits well inside it. */
export const HEADER_BYTES = 256 * 1024;

/** The oriented size, and the EXIF orientation (1 when there is none). */
export type ImageHeader = { width: number; height: number; orientation: number };

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) =>
  ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);

/** Orientations 5 to 8 turn the picture a quarter: width and height swap. */
function oriented(width: number, height: number, orientation: number): ImageHeader | null {
  if (!(width > 0 && height > 0)) return null;
  const o = orientation >= 1 && orientation <= 8 ? orientation : 1;
  return o >= 5
    ? { width: height, height: width, orientation: o }
    : { width, height, orientation: o };
}

/** The orientation tag (0x0112) of an EXIF block that starts at `start` ("Exif\0\0" excluded). */
function exifOrientation(b: Uint8Array, start: number, end: number): number {
  if (start + 8 > end) return 1;
  const little = b[start] === 0x49 && b[start + 1] === 0x49;
  const big = b[start] === 0x4d && b[start + 1] === 0x4d;
  if (!little && !big) return 1;
  const r16 = (i: number) => (little ? u16le(b, i) : u16be(b, i));
  const r32 = (i: number) => (little ? (u16le(b, i) | (u16le(b, i + 2) << 16)) >>> 0 : u32be(b, i));
  const ifd = start + r32(start + 4);
  if (ifd + 2 > end) return 1;
  const count = r16(ifd);
  for (let k = 0; k < count; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > end) break;
    if (r16(e) === 0x0112) return r16(e + 8);
  }
  return 1;
}

function jpeg(b: Uint8Array): ImageHeader | null {
  let orientation = 1;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    // Fill bytes and markers without a length.
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const len = u16be(b, i + 2);
    if (len < 2) return null;
    const body = i + 4;
    if (marker === 0xe1 && body + 6 <= b.length) {
      const exif =
        b[body] === 0x45 && b[body + 1] === 0x78 && b[body + 2] === 0x69 && b[body + 3] === 0x66;
      if (exif) orientation = exifOrientation(b, body + 6, Math.min(b.length, i + 2 + len));
    }
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    const sof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) {
      if (body + 5 > b.length) return null;
      return oriented(u16be(b, body + 3), u16be(b, body + 1), orientation);
    }
    // Start of scan: the frame header should have come first.
    if (marker === 0xda) return null;
    i += 2 + len;
  }
  return null;
}

const chunkType = (b: Uint8Array, i: number) =>
  String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);

/**
 * PNG: IHDR's size, turned by an eXIf chunk's orientation, which Chromium applies (it ignores a
 * WebP's). The chunks before the image data are read for it; when they run past the bytes read,
 * the orientation isn't known and the header is null (a whole decode).
 */
function png(b: Uint8Array): ImageHeader | null {
  if (b.length < 24) return null;
  // "IHDR" right after the signature and the chunk length.
  if (chunkType(b, 8) !== "IHDR") return null;
  let i = 8;
  while (i + 8 <= b.length) {
    const type = chunkType(b, i);
    if (type === "IDAT" || type === "IEND") return oriented(u32be(b, 16), u32be(b, 20), 1);
    const body = i + 8;
    const end = body + u32be(b, i);
    if (type === "eXIf") {
      if (end > b.length) return null;
      // Some writers keep JPEG's "Exif\0\0" in front of the TIFF header.
      const tiff = chunkType(b, body - 4) === "Exif" ? body + 6 : body;
      return oriented(u32be(b, 16), u32be(b, 20), exifOrientation(b, tiff, end));
    }
    // The chunk, its length and type, and its CRC.
    i = end + 4;
  }
  return null;
}

function webp(b: Uint8Array): ImageHeader | null {
  if (b.length < 30) return null;
  const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
  if (chunk === "VP8 ") {
    // The key frame's start code, then 14-bit width and height.
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return oriented(u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff, 1);
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return oriented((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, 1);
  }
  if (chunk === "VP8X") return oriented(u24le(b, 24) + 1, u24le(b, 27) + 1, 1);
  return null;
}

/** The oriented size from a file's first bytes, or null when they can't be read. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  const b = bytes;
  if (b.length < 4) return null;
  try {
    if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b);
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return png(b);
    const riff = String.fromCharCode(b[0], b[1], b[2], b[3]);
    if (riff === "RIFF" && b.length >= 12) {
      if (String.fromCharCode(b[8], b[9], b[10], b[11]) === "WEBP") return webp(b);
    }
  } catch {
    return null;
  }
  return null;
}

/** Reads `blob`'s header, or null (no header, or the read failed). */
export async function blobHeader(blob: Blob): Promise<ImageHeader | null> {
  try {
    return readImageHeader(new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer()));
  } catch {
    return null;
  }
}
