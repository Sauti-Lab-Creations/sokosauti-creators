// Magic-byte checks shared by the server (validateUploadedMedia) and the phone (the create flow's
// inspect step). Sniffing the bytes, never the client-supplied Content-Type, stops an SVG, HTML
// page or script from passing as an image or video.

/** How many leading bytes the checks read. */
export const SNIFF_BYTES = 64;

const eq = (b: Uint8Array, offset: number, sig: number[]) =>
  sig.every((v, i) => b[offset + i] === v);

const ascii = (b: Uint8Array, offset: number, s: string) =>
  [...s].every((c, i) => b[offset + i] === c.charCodeAt(0));

/** The four-character `ftyp` brand of an ISO media file (MP4, MOV, HEIC, 3GP), or null. */
function ftypBrand(b: Uint8Array): string | null {
  if (b.length < 12 || !ascii(b, 4, "ftyp")) return null;
  return String.fromCharCode(b[8], b[9], b[10], b[11]);
}

const MP4_BRANDS = [
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "dash",
  "M4V ",
  "M4VH",
  "M4VP",
  "mmp4",
];
const HEIC_BRANDS = ["heic", "heix", "heis", "hevc", "hevx", "mif1", "msf1"];

/**
 * The media type the bytes really are: JPEG, PNG, GIF, WebP, HEIC, MP4, MOV or WebM, else null.
 * Any EBML file reads as `video/webm`, Matroska included; `isMatroska` tells them apart.
 */
export function sniffMime(bytes: Uint8Array): string | null {
  const b = bytes;
  if (b.length < 12) return null;
  // JPEG: FF D8 FF
  if (eq(b, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (eq(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // GIF87a / GIF89a
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return "image/gif";
  // WEBP: 'RIFF' .... 'WEBP'
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "image/webp";
  // HEIC/HEIF/MP4/MOV/M4V: 'ftyp' at offset 4
  const brand = ftypBrand(b);
  if (brand) {
    if (MP4_BRANDS.includes(brand)) return "video/mp4";
    if (brand === "qt  ") return "video/quicktime";
    if (HEIC_BRANDS.includes(brand)) return "image/heic";
  }
  // WebM / Matroska (EBML header 1A 45 DF A3)
  if (eq(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  return null;
}

/** An EBML file whose DocType is `matroska` (an MKV), found in the first 64 bytes. */
export function isMatroska(bytes: Uint8Array): boolean {
  if (!eq(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) return false;
  const end = Math.min(bytes.length, SNIFF_BYTES) - "matroska".length;
  for (let i = 4; i <= end; i++) if (ascii(bytes, i, "matroska")) return true;
  return false;
}

/** A 3GP or 3G2 file: an ISO media file whose `ftyp` brand starts with `3gp` or `3g2`. */
export function is3gp(bytes: Uint8Array): boolean {
  const brand = ftypBrand(bytes);
  return !!brand && (brand.startsWith("3gp") || brand.startsWith("3g2"));
}

/** An AVI file: 'RIFF' .... 'AVI '. */
export function isAvi(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "AVI ");
}

/** The storage file extension for a sniffed type (`jpg` for JPEG), or null. */
export function extForMime(mime: string): string | null {
  switch (mime) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/gif":
      return "gif";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "video/mp4":
      return "mp4";
    case "video/quicktime":
      return "mov";
    case "video/webm":
      return "webm";
    default:
      return null;
  }
}
