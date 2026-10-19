// The secret the directory sync signs and verifies with: DIRECTORY_WEBHOOK_SECRET only.
// Without it nothing is signed and every inbound request is refused as unconfigured.
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SECRET_NOT_CONFIGURED,
  directorySecret,
  hmacSha256Hex,
  readDirectoryEnv,
  signDirectoryBody,
  timingSafeEqual,
  verifyDirectorySignature,
  type DirectoryEnv,
} from "../../src/lib/directory-webhook.server";

const BODY = JSON.stringify({ event: "escrow.funded", booking_id: "b1" });
const SECRET = "directory-secret";
const hex = (secret: string, body = BODY) =>
  createHmac("sha256", secret).update(body).digest("hex");

const configured: DirectoryEnv = { DIRECTORY_WEBHOOK_SECRET: SECRET };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verifyDirectorySignature", () => {
  it("accepts a signature made with DIRECTORY_WEBHOOK_SECRET", async () => {
    await expect(verifyDirectorySignature(BODY, `sha256=${hex(SECRET)}`, configured)).resolves.toBe(
      "valid",
    );
  });

  it("rejects a signature made with any other secret", async () => {
    await expect(
      verifyDirectorySignature(BODY, `sha256=${hex("wrong-secret")}`, configured),
    ).resolves.toBe("invalid");
  });

  it("rejects a valid signature over a different body", async () => {
    await expect(
      verifyDirectorySignature(`${BODY} `, `sha256=${hex(SECRET)}`, configured),
    ).resolves.toBe("invalid");
  });

  it("rejects a missing or empty signature", async () => {
    for (const header of [null, undefined, "", "sha256="]) {
      await expect(verifyDirectorySignature(BODY, header, configured)).resolves.toBe("invalid");
    }
  });

  it("takes bare hex and any case, as the route always has", async () => {
    await expect(verifyDirectorySignature(BODY, hex(SECRET), configured)).resolves.toBe("valid");
    await expect(
      verifyDirectorySignature(BODY, `SHA256=${hex(SECRET).toUpperCase()}`, configured),
    ).resolves.toBe("valid");
  });

  it("reports unconfigured when the secret is unset (empty counts as unset)", async () => {
    await expect(verifyDirectorySignature(BODY, `sha256=${hex(SECRET)}`, {})).resolves.toBe(
      "unconfigured",
    );
    await expect(
      verifyDirectorySignature(BODY, `sha256=${hex("")}`, { DIRECTORY_WEBHOOK_SECRET: "" }),
    ).resolves.toBe("unconfigured");
  });
});

describe("signDirectoryBody", () => {
  it("signs with DIRECTORY_WEBHOOK_SECRET", async () => {
    expect(directorySecret(configured)).toBe(SECRET);
    await expect(signDirectoryBody(BODY, configured)).resolves.toBe(`sha256=${hex(SECRET)}`);
  });

  it("has nothing to sign with when the secret is unset or empty", async () => {
    expect(directorySecret({})).toBeNull();
    expect(directorySecret({ DIRECTORY_WEBHOOK_SECRET: "" })).toBeNull();
    await expect(signDirectoryBody(BODY, {})).resolves.toBeNull();
  });

  it("a signed body verifies on the receiving side", async () => {
    const header = await signDirectoryBody(BODY, configured);
    await expect(verifyDirectorySignature(BODY, header, configured)).resolves.toBe("valid");
  });
});

describe("readDirectoryEnv and helpers", () => {
  it("reads DIRECTORY_WEBHOOK_SECRET from process.env at call time", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", SECRET);
    expect(readDirectoryEnv()).toEqual({ DIRECTORY_WEBHOOK_SECRET: SECRET });
    expect(directorySecret()).toBe(SECRET);
    await expect(signDirectoryBody(BODY)).resolves.toBe(`sha256=${hex(SECRET)}`);
    await expect(verifyDirectorySignature(BODY, `sha256=${hex(SECRET)}`)).resolves.toBe("valid");
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
    expect(directorySecret()).toBeNull();
    await expect(verifyDirectorySignature(BODY, `sha256=${hex(SECRET)}`)).resolves.toBe(
      "unconfigured",
    );
  });

  it("names the secret in the not-configured message", () => {
    expect(SECRET_NOT_CONFIGURED).toBe("DIRECTORY_WEBHOOK_SECRET not configured");
  });

  it("computes the same HMAC as node:crypto", async () => {
    await expect(hmacSha256Hex(SECRET, BODY)).resolves.toBe(hex(SECRET));
  });

  it("compares strings exactly", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});
