// A brand account is never listed in the Creator Directory (owner, 2 Nov 2026), so its Premium
// needs none of the listing fields a creator's does, and the billing page shows it no checklist.
import { describe, expect, it } from "vitest";
import {
  listingGaps,
  listingGapsFor,
  premiumStartGaps,
} from "../../src/lib/billing/listing-readiness";

const NOW = new Date("2026-11-02T12:00:00.000Z");

describe("the Premium start gate per account kind", () => {
  it("asks a new creator for every listing field", () => {
    expect(premiumStartGaps(null, {}, NOW, "creator")).toEqual(listingGaps({}));
    expect(premiumStartGaps(null, {}, NOW)).toEqual(listingGaps({}));
    expect(listingGapsFor({}, "creator")).toEqual(listingGaps({}));
  });

  it("asks a brand for nothing: it is never listed", () => {
    expect(premiumStartGaps(null, {}, NOW, "brand")).toEqual([]);
    expect(listingGapsFor({}, "brand")).toEqual([]);
  });
});
