// The device tier and the community normaliser gate (src/lib/android/deviceTier.ts). Low tier
// (2 GB or less, Save-Data, reduced motion) turns every create-flow transition into a short fade;
// the gate (owner decision O3) keeps other creators' videos off mobile data and small phones.
import { describe, expect, it } from "vitest";
import {
  communityGateOpen,
  deviceTier,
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
