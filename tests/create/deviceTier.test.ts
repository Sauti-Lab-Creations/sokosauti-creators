// The device tier and the normaliser gates (src/lib/android/deviceTier.ts). Low tier (2 GB or less,
// Save-Data, reduced motion) turns every create-flow transition into a short fade; the community
// gate (owner decision O3) keeps other creators' videos off mobile data and small phones, and the
// own-mode gate (create-v3 4) keeps a phone from re-downloading its own big or just-posted videos.
import { describe, expect, it } from "vitest";
import {
  OWN_NORMALIZE_MAX_BYTES,
  communityGateOpen,
  deviceTier,
  ownGateOpen,
  ownNormalizeAllowed,
  readDeviceSignals,
  readDeviceTier,
} from "../../src/lib/android/deviceTier";

describe("device tier", () => {
  it("is low with 2 GB of memory or less, Save-Data, or reduced motion", () => {
    expect(deviceTier({ deviceMemory: 2 })).toBe("low");
    expect(deviceTier({ deviceMemory: 1 })).toBe("low");
    expect(deviceTier({ deviceMemory: 4, saveData: true })).toBe("low");
    expect(deviceTier({ deviceMemory: 8, reducedMotion: true })).toBe("low");
  });

  it("is normal otherwise, and when the browser says nothing", () => {
    expect(deviceTier({ deviceMemory: 3 })).toBe("normal");
    expect(deviceTier({ deviceMemory: 4, saveData: false, reducedMotion: false })).toBe("normal");
    expect(deviceTier({})).toBe("normal");
  });

  it("reads nothing on the server", () => {
    expect(readDeviceSignals()).toEqual({});
    expect(readDeviceTier()).toBe("normal");
  });
});

describe("community gate (O3)", () => {
  it("is open off mobile data, with Save-Data off and 4 GB or more", () => {
    expect(communityGateOpen({ connectionType: "wifi", deviceMemory: 4 })).toBe(true);
    expect(communityGateOpen({ connectionType: "ethernet", deviceMemory: 8 })).toBe(true);
  });

  it("is open when the browser doesn't report memory or the connection (desktop)", () => {
    expect(communityGateOpen({})).toBe(true);
  });

  it("is shut on mobile data, with Save-Data, or under 4 GB", () => {
    expect(communityGateOpen({ connectionType: "cellular", deviceMemory: 8 })).toBe(false);
    expect(communityGateOpen({ connectionType: "wifi", saveData: true })).toBe(false);
    expect(communityGateOpen({ connectionType: "wifi", deviceMemory: 3 })).toBe(false);
  });
});

describe("own-mode gate (create-v3 4 item 2)", () => {
  const MB = 1024 * 1024;
  const MIN = 60 * 1000;
  const NOW = 50_000_000;
  const long = { lastLiveAt: NOW - 60 * MIN, now: NOW };
  const wifi8 = { connectionType: "wifi", deviceMemory: 8 };

  it.each([
    ["Wi-Fi, 8 GB, 120 MB, an hour after a post", wifi8, 120 * MB, long, true],
    ["exactly 200 MB", wifi8, OWN_NORMALIZE_MAX_BYTES, long, true],
    ["4 GB", { connectionType: "wifi", deviceMemory: 4 }, 120 * MB, long, true],
    ["unknown memory and connection (desktop)", {}, 120 * MB, long, true],
    ["never posted on this phone", wifi8, 120 * MB, { lastLiveAt: null, now: NOW }, true],
    ["mobile data", { connectionType: "cellular", deviceMemory: 8 }, 120 * MB, long, false],
    ["Save-Data", { ...wifi8, saveData: true }, 120 * MB, long, false],
    ["2 GB", { connectionType: "wifi", deviceMemory: 2 }, 120 * MB, long, false],
    ["3 GB", { connectionType: "wifi", deviceMemory: 3 }, 120 * MB, long, false],
    ["a 250 MB source", wifi8, 250 * MB, long, false],
    ["a size the server didn't give", wifi8, null, long, false],
    ["5 minutes after a post", wifi8, 120 * MB, { lastLiveAt: NOW - 5 * MIN, now: NOW }, false],
    ["10 minutes after a post", wifi8, 120 * MB, { lastLiveAt: NOW - 10 * MIN, now: NOW }, true],
  ] as const)("%s", (_name, signals, bytes, at, allowed) => {
    expect(ownNormalizeAllowed(signals, bytes, at)).toBe(allowed);
  });

  it("checks what it can before any request, and a clock moved back doesn't hold it shut", () => {
    expect(ownGateOpen(wifi8, null, NOW)).toBe(true);
    expect(ownGateOpen({ connectionType: "cellular" }, null, NOW)).toBe(false);
    expect(ownGateOpen(wifi8, NOW - 60_000, NOW)).toBe(false);
    expect(ownGateOpen(wifi8, NOW + 60_000, NOW)).toBe(true);
  });
});
