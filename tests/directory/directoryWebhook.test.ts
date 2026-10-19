// Stage 1 of the marketplace -> directory rename: which secret and URL the sync uses.
// Inbound requests verify against either secret; outbound requests sign with the old
// secret while it is set (stage 2 flips that); the listing push prefers the new URL.
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SECRET_NOT_CONFIGURED,
  directoryWebhookUrl,
  hmacSha256Hex,
  readDirectoryEnv,
  signDirectoryBody,
  signingSecret,
  timingSafeEqual,
  verificationSecrets,
  verifyDirectorySignature,
  type DirectoryEnv,
} from "../../src/lib/directory-webhook.server";

const BODY = JSON.stringify({ event: "escrow.funded", booking_id: "b1" });
const NEW = "new-secret";
const OLD = "old-secret";
const hex = (secret: string, body = BODY) =>
  createHmac("sha256", secret).update(body).digest("hex");

const both: DirectoryEnv = { DIRECTORY_WEBHOOK_SECRET: NEW, MARKETPLACE_WEBHOOK_SECRET: OLD };
const newOnly: DirectoryEnv = { DIRECTORY_WEBHOOK_SECRET: NEW };
const oldOnly: DirectoryEnv = { MARKETPLACE_WEBHOOK_SECRET: OLD };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("verifyDirectorySignature: either secret is accepted", () => {
  it("accepts a signature made with the new secret", async () => {
    for (const env of [both, newOnly]) {
      await expect(verifyDirectorySignature(BODY, `sha256=${hex(NEW)}`, env)).resolves.toBe(
        "valid",
      );
    }
  });

  it("accepts a signature made with the old secret", async () => {
    for (const env of [both, oldOnly]) {
      await expect(verifyDirectorySignature(BODY, `sha256=${hex(OLD)}`, env)).resolves.toBe(
        "valid",
      );
    }
  });

  it("rejects a signature made with any other secret", async () => {
    for (const env of [both, newOnly, oldOnly]) {
      await expect(
        verifyDirectorySignature(BODY, `sha256=${hex("wrong-secret")}`, env),
      ).resolves.toBe("invalid");
    }
  });

  it("rejects a secret that is configured only under the other name", async () => {
    await expect(verifyDirectorySignature(BODY, `sha256=${hex(OLD)}`, newOnly)).resolves.toBe(
      "invalid",
    );
    await expect(verifyDirectorySignature(BODY, `sha256=${hex(NEW)}`, oldOnly)).resolves.toBe(
      "invalid",
    );
  });

  it("rejects a valid signature over a different body", async () => {
    await expect(verifyDirectorySignature(`${BODY} `, `sha256=${hex(NEW)}`, both)).resolves.toBe(
      "invalid",
    );
  });

  it("rejects a missing or empty signature", async () => {
    for (const header of [null, undefined, "", "sha256="]) {
      await expect(verifyDirectorySignature(BODY, header, both)).resolves.toBe("invalid");
    }
  });

  it("takes bare hex and any case, as the route always has", async () => {
    await expect(verifyDirectorySignature(BODY, hex(NEW), both)).resolves.toBe("valid");
    await expect(
      verifyDirectorySignature(BODY, `SHA256=${hex(OLD).toUpperCase()}`, both),
    ).resolves.toBe("valid");
  });

  it("reports unconfigured when neither secret is set (empty counts as unset)", async () => {
    await expect(verifyDirectorySignature(BODY, `sha256=${hex(NEW)}`, {})).resolves.toBe(
      "unconfigured",
    );
    await expect(
      verifyDirectorySignature(BODY, `sha256=${hex(NEW)}`, {
        DIRECTORY_WEBHOOK_SECRET: "",
        MARKETPLACE_WEBHOOK_SECRET: "",
      }),
    ).resolves.toBe("unconfigured");
  });

  it("lists each distinct configured secret once, new name first", () => {
    expect(verificationSecrets(both)).toEqual([NEW, OLD]);
    expect(verificationSecrets(oldOnly)).toEqual([OLD]);
    expect(
      verificationSecrets({ DIRECTORY_WEBHOOK_SECRET: OLD, MARKETPLACE_WEBHOOK_SECRET: OLD }),
    ).toEqual([OLD]);
    expect(verificationSecrets({})).toEqual([]);
  });
});

describe("signingSecret: stage 1 prefers the old secret", () => {
  it("signs with MARKETPLACE_WEBHOOK_SECRET when both are set", async () => {
    expect(signingSecret(both)).toBe(OLD);
    await expect(signDirectoryBody(BODY, both)).resolves.toBe(`sha256=${hex(OLD)}`);
  });

  it("signs with DIRECTORY_WEBHOOK_SECRET when only it is set", async () => {
    expect(signingSecret(newOnly)).toBe(NEW);
    await expect(signDirectoryBody(BODY, newOnly)).resolves.toBe(`sha256=${hex(NEW)}`);
  });

  it("signs with MARKETPLACE_WEBHOOK_SECRET when only it is set", async () => {
    expect(signingSecret(oldOnly)).toBe(OLD);
  });

  it("falls back to the new secret when the old one is empty", () => {
    expect(signingSecret({ DIRECTORY_WEBHOOK_SECRET: NEW, MARKETPLACE_WEBHOOK_SECRET: "" })).toBe(
      NEW,
    );
  });

  it("has nothing to sign with when neither is set", async () => {
    expect(signingSecret({})).toBeNull();
    await expect(signDirectoryBody(BODY, {})).resolves.toBeNull();
  });

  it("a signed body verifies on the receiving side in every secret combination", async () => {
    for (const sender of [both, newOnly, oldOnly]) {
      for (const receiver of [both, sender]) {
        const header = await signDirectoryBody(BODY, sender);
        await expect(verifyDirectorySignature(BODY, header, receiver)).resolves.toBe("valid");
      }
    }
  });
});

describe("directoryWebhookUrl: the new URL wins", () => {
  const NEW_URL = "https://new.test/functions/v1/sync-creator-listing";
  const OLD_URL = "https://old.test/functions/v1/sync-creator-listing";

  it("uses DIRECTORY_WEBHOOK_URL when set", () => {
    expect(
      directoryWebhookUrl({ DIRECTORY_WEBHOOK_URL: NEW_URL, MARKETPLACE_WEBHOOK_URL: OLD_URL }),
    ).toBe(NEW_URL);
    expect(directoryWebhookUrl({ DIRECTORY_WEBHOOK_URL: NEW_URL })).toBe(NEW_URL);
  });

  it("falls back to MARKETPLACE_WEBHOOK_URL", () => {
    expect(directoryWebhookUrl({ MARKETPLACE_WEBHOOK_URL: OLD_URL })).toBe(OLD_URL);
    expect(
      directoryWebhookUrl({ DIRECTORY_WEBHOOK_URL: "", MARKETPLACE_WEBHOOK_URL: OLD_URL }),
    ).toBe(OLD_URL);
  });

  it("is null when neither is set", () => {
    expect(directoryWebhookUrl({})).toBeNull();
  });
});

describe("readDirectoryEnv and helpers", () => {
  it("reads the four variables from process.env at call time", () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", NEW);
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", OLD);
    vi.stubEnv("DIRECTORY_WEBHOOK_URL", "https://new.test");
    vi.stubEnv("MARKETPLACE_WEBHOOK_URL", "https://old.test");
    expect(readDirectoryEnv()).toEqual({
      DIRECTORY_WEBHOOK_SECRET: NEW,
      MARKETPLACE_WEBHOOK_SECRET: OLD,
      DIRECTORY_WEBHOOK_URL: "https://new.test",
      MARKETPLACE_WEBHOOK_URL: "https://old.test",
    });
    expect(signingSecret()).toBe(OLD);
    expect(directoryWebhookUrl()).toBe("https://new.test");
  });

  it("names both secrets in the not-configured message", () => {
    expect(SECRET_NOT_CONFIGURED).toBe(
      "DIRECTORY_WEBHOOK_SECRET (or MARKETPLACE_WEBHOOK_SECRET) not configured",
    );
  });

  it("computes the same HMAC as node:crypto", async () => {
    await expect(hmacSha256Hex(NEW, BODY)).resolves.toBe(hex(NEW));
  });

  it("compares strings exactly", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});
