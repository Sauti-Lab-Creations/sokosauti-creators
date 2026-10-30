// A photo's size from its header (create-v3 2.7): JPEG SOF with the EXIF orientation, PNG IHDR with
// an eXIf orientation, and WebP VP8, VP8L and VP8X, from small real files (tests/create/fixtures/images, made with Pillow);
// anything else, or a cut-off header, is null and the photo is decoded whole.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readImageHeader } from "../../src/lib/create/imageHeader";

const bytes = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/images/${name}`, import.meta.url)));

describe("readImageHeader", () => {
  it("reads a JPEG's frame size", () => {
    expect(readImageHeader(bytes("plain-30x20.jpg"))).toEqual({
      width: 30,
      height: 20,
      orientation: 1,
    });
  });

  it("turns the size for EXIF orientations 5 to 8, as the decoder will", () => {
    expect(readImageHeader(bytes("exif6-30x20.jpg"))).toEqual({
      width: 20,
      height: 30,
      orientation: 6,
    });
    // A progressive JPEG (SOF2), orientation 8.
    expect(readImageHeader(bytes("exif8-30x20-progressive.jpg"))).toEqual({
      width: 20,
      height: 30,
      orientation: 8,
    });
  });

  it("reads PNG IHDR and WebP VP8, VP8L and VP8X", () => {
    for (const f of [
      "plain-30x20.png",
      "lossy-30x20.webp",
      "lossless-30x20.webp",
      "alpha-30x20.webp",
    ]) {
      expect(readImageHeader(bytes(f)), f).toEqual({ width: 30, height: 20, orientation: 1 });
    }
  });

  it("turns a PNG by its eXIf orientation, as Chromium does", () => {
    // Stored 30 × 20 with orientation 6 (Pillow writes eXIf before IDAT).
    expect(readImageHeader(bytes("exif6-30x20.png"))).toEqual({
      width: 20,
      height: 30,
      orientation: 6,
    });
    // JPEG's "Exif\0\0" in front of the TIFF header is read too.
    const plain = bytes("exif6-30x20.png");
    const at = plain.findIndex((_, i) => String.fromCharCode(...plain.slice(i, i + 4)) === "eXIf");
    const len = new DataView(plain.buffer).getUint32(at - 4);
    const prefixed = new Uint8Array(plain.length + 6);
    prefixed.set(plain.slice(0, at - 4));
    new DataView(prefixed.buffer).setUint32(at - 4, len + 6);
    prefixed.set(new TextEncoder().encode("eXIfExif"), at);
    prefixed.set(plain.slice(at + 4), at + 10);
    expect(readImageHeader(prefixed)?.orientation).toBe(6);
  });

  it("is null for a PNG whose chunks before the image data run past the bytes read", () => {
    // Cut inside the eXIf chunk: its orientation can't be known.
    expect(readImageHeader(bytes("exif6-30x20.png").slice(0, 45))).toBeNull();
    // Cut before any image data: an eXIf chunk could still come.
    expect(readImageHeader(bytes("plain-30x20.png").slice(0, 33))).toBeNull();
  });

  it("is null for what it can't read", () => {
    expect(readImageHeader(new Uint8Array([]))).toBeNull();
    expect(readImageHeader(new TextEncoder().encode("GIF89a........"))).toBeNull();
    // A JPEG cut before its frame header.
    expect(readImageHeader(bytes("exif6-30x20.jpg").slice(0, 40))).toBeNull();
    // A broken marker.
    const broken = bytes("plain-30x20.jpg").slice();
    broken[2] = 0x00;
    expect(readImageHeader(broken)).toBeNull();
  });
});
