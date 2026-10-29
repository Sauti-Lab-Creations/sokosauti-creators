import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Digital Asset Links for the Android app (TWA, package "com.sokosauti.creators").
// Served as a static file at /.well-known/assetlinks.json; Android verifies
// the app's App Links against it, and a missing key means the app opens
// with a URL bar (or links open in the browser) for that build.

const FINGERPRINTS = [
  // Play app signing key (installs from Google Play): deployment_cert.der.
  "B6:19:8F:65:32:C7:CD:6A:08:96:AA:DF:BF:E2:85:2C:0B:13:9C:26:C9:B9:BD:A3:DF:E2:38:E3:91:43:79:EE",
  // Play's quantum-ready hybrid key, classical part: hybrid_classical_cert.der.
  "BF:0E:21:72:95:9F:AE:B2:88:38:13:2D:EB:F9:D4:C2:C7:1A:23:CC:C5:90:24:D0:C8:CF:CF:FF:F3:20:DD:CA",
  // Upload key (sideloaded test APKs), shared with the SokoSauti business app.
  "81:CE:1D:D7:CB:04:5B:35:6B:88:D9:B0:06:89:39:EC:64:EB:DC:F6:66:CF:D1:4F:38:B2:70:6A:10:AE:3C:F3",
];

const raw = readFileSync("public/.well-known/assetlinks.json", "utf8");

describe("public/.well-known/assetlinks.json", () => {
  it("is exactly one statement for package com.sokosauti.creators with the three keys in order", () => {
    expect(JSON.parse(raw)).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.sokosauti.creators",
          sha256_cert_fingerprints: FINGERPRINTS,
        },
      },
    ]);
  });

  it("lists well-formed, unique SHA-256 fingerprints and no placeholders", () => {
    const [statement] = JSON.parse(raw) as Array<{
      target: { sha256_cert_fingerprints: string[] };
    }>;
    const keys = statement!.target.sha256_cert_fingerprints;
    expect(keys).toHaveLength(3);
    for (const key of keys) {
      expect(key).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect(raw).not.toMatch(/PLACEHOLDER|TODO|REPLACE|XX:XX/i);
  });
});
