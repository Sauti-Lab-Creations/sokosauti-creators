// What the SokoSauti creator directory is told about a creator's Premium
// (loadCreatorPayload's is_premium / is_verified / premium_expires_at).
import { describe, expect, it } from "vitest";
import { premiumMirror } from "../../src/lib/marketplace.server";

const NOW = new Date("2026-10-19T12:00:00.000Z");
const END = "2026-11-18T12:00:00.000Z";
const NOT_PREMIUM = { is_premium: false, is_verified: false, premium_expires_at: null };

describe("premiumMirror", () => {
  it("a Premium row with a scheduled move to Free still counts until the period end", () => {
    // pending_plan does not matter here: only plan and the period end do.
    expect(premiumMirror({ plan: "premium", current_period_end: END }, NOW)).toEqual({
      is_premium: true,
      is_verified: true,
      premium_expires_at: END,
    });
  });

  it("a Free row is not Premium and has no expiry", () => {
    expect(premiumMirror({ plan: "free", current_period_end: null }, NOW)).toEqual(NOT_PREMIUM);
  });

  it("a Premium row whose period has passed (not yet settled) is not Premium", () => {
    const past = "2026-10-18T12:00:00.000Z";
    expect(premiumMirror({ plan: "premium", current_period_end: past }, NOW)).toEqual({
      is_premium: false,
      is_verified: false,
      premium_expires_at: past,
    });
  });

  it("without a row the creator is not Premium (profile flags are never trusted)", () => {
    // A creator can write profiles.is_premium themselves; the mirror takes
    // only the lifecycle row, and SokoSauti never shortens a listing.
    expect(premiumMirror(null, NOW)).toEqual(NOT_PREMIUM);
  });
});
