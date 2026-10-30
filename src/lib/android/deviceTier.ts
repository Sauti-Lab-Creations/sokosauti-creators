// How much motion and background work this phone gets. On the low tier every create-flow transition
// becomes a 120 ms opacity fade, with no flight, sheen, ripple or shake (a shake becomes a 2 px
// outline flash in --destructive for 240 ms).

export type DeviceTier = "low" | "normal";

/** What the browser tells us about the phone. Every field may be missing. */
export interface DeviceSignals {
  /** navigator.deviceMemory, in GB (Chrome rounds it: 0.25 to 8). */
  deviceMemory?: number;
  /** navigator.connection.saveData. */
  saveData?: boolean;
  /** navigator.connection.type ("wifi", "cellular", ...). */
  connectionType?: string;
  /** matchMedia("(prefers-reduced-motion: reduce)").matches. */
  reducedMotion?: boolean;
}

/** Low tier: 2 GB of memory or less, Save-Data on, or reduced motion asked for. */
export function deviceTier(s: DeviceSignals): DeviceTier {
  if (typeof s.deviceMemory === "number" && s.deviceMemory <= 2) return "low";
  if (s.saveData === true) return "low";
  if (s.reducedMotion === true) return "low";
  return "normal";
}

/**
 * Whether the background normaliser may work on other creators' videos (COMMUNITY_GATE, owner
 * decision O3): not on mobile data, Save-Data off, and 4 GB of memory or more. A browser that
 * doesn't report the memory (desktop) or the connection type is allowed.
 */
export function communityGateOpen(s: DeviceSignals): boolean {
  if (s.connectionType === "cellular") return false;
  if (s.saveData === true) return false;
  if (typeof s.deviceMemory === "number" && s.deviceMemory < 4) return false;
  return true;
}

/** The largest of the creator's own videos this phone re-downloads to normalise (create-v3 4 item 2). */
export const OWN_NORMALIZE_MAX_BYTES = 200 * 1024 * 1024;

/** How long after this phone's last post went live before it re-downloads its own videos. */
export const OWN_NORMALIZE_AFTER_LIVE_MS = 10 * 60 * 1000;

/**
 * The part of the own-mode gate known before any request: the community gate's conditions, and 10
 * minutes since this phone's last post went live (`lastLiveAt`, null: none). A clock that moved
 * back past the last post doesn't hold the gate shut.
 */
export function ownGateOpen(s: DeviceSignals, lastLiveAt: number | null, now: number): boolean {
  if (!communityGateOpen(s)) return false;
  if (lastLiveAt !== null && now >= lastLiveAt && now - lastLiveAt < OWN_NORMALIZE_AFTER_LIVE_MS) {
    return false;
  }
  return true;
}

/**
 * Whether the normaliser may re-download and re-encode one of the creator's own videos (create-v3 4
 * item 2, NORMALIZER_QUIET): `ownGateOpen`, and the source is 200 MB or less by a HEAD request's
 * Content-Length (`bytes`, null: unknown, which is refused). Otherwise the post waits for a Premium
 * community helper, so a 2 GB phone on mobile data never re-downloads its own video.
 */
export function ownNormalizeAllowed(
  s: DeviceSignals,
  bytes: number | null,
  at: { lastLiveAt: number | null; now: number },
): boolean {
  if (!ownGateOpen(s, at.lastLiveAt, at.now)) return false;
  return bytes !== null && bytes <= OWN_NORMALIZE_MAX_BYTES;
}

type NavigatorWithHints = Navigator & {
  deviceMemory?: number;
  connection?: { saveData?: boolean; type?: string };
};

/** Reads the signals from this browser. Empty on the server. */
export function readDeviceSignals(): DeviceSignals {
  if (typeof navigator === "undefined") return {};
  const nav = navigator as NavigatorWithHints;
  let reducedMotion: boolean | undefined;
  try {
    reducedMotion =
      typeof matchMedia === "function"
        ? matchMedia("(prefers-reduced-motion: reduce)").matches
        : undefined;
  } catch {
    reducedMotion = undefined;
  }
  return {
    deviceMemory: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
    saveData: nav.connection?.saveData,
    connectionType: nav.connection?.type,
    reducedMotion,
  };
}

/** This phone's tier, read now. "normal" on the server. */
export function readDeviceTier(): DeviceTier {
  return deviceTier(readDeviceSignals());
}
