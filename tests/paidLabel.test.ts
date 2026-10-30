// What a post says about money (src/lib/paidLabel.ts, AD-SPEC 2.1 and 2.2): "Paid partnership" only
// from a post_bookings row the server wrote; the creator's own brand text only ever as a Brand deal;
// "@brand × @creator" names the brand by its profile here, else its business name without "@", else
// its username as text, and never the literal "Brand".
import { describe, expect, it } from "vitest";

import {
  bookedMonth,
  brandMention,
  labelOf,
  paidLabel,
  partnershipAria,
  partnershipLine,
  shortDate,
  type BookedRow,
} from "../src/lib/paidLabel";

const row = (over: Partial<BookedRow> = {}): BookedRow => ({
  booking_state: "open",
  brand_name: "Kilimo Fresh Ltd",
  brand_username: "kilimofresh",
  brand_user_id: "brand-1",
  verified_at: "2026-11-03T09:00:00Z",
  ...over,
});

describe("paidLabel", () => {
  it("booked while the booking is open or paid, with the brand's profile handle when it has one", () => {
    expect(paidLabel("anything", row(), "kilimo_ke")).toEqual({
      kind: "booked",
      brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: "kilimo_ke" },
      since: "2026-11-03T09:00:00Z",
    });
    expect(paidLabel(null, row({ booking_state: "paid" }))).toMatchObject({
      kind: "booked",
      brand: { handle: null },
    });
  });

  it("nothing once the booking is refunded or cancelled: the brand text was SokoSauti's, not a claim", () => {
    expect(paidLabel("Kilimo Fresh Ltd", row({ booking_state: "refunded" }))).toBeNull();
    expect(paidLabel("Kilimo Fresh Ltd", row({ booking_state: "cancelled" }))).toBeNull();
  });

  it("a Brand deal from the creator's own text, never a verified label", () => {
    expect(paidLabel("  Java House ", null)).toEqual({ kind: "deal", brand: "Java House" });
    expect(paidLabel("   ", null)).toBeNull();
    expect(paidLabel(null, undefined)).toBeNull();
  });

  it("an older server's post (no `paid`) shows its brand text as a Brand deal", () => {
    expect(labelOf({ collab_brand: "Java House" })).toEqual({ kind: "deal", brand: "Java House" });
    expect(labelOf({ collab_brand: "Java House", paid: null })).toBeNull();
  });
});

describe("@brand × @creator", () => {
  const brand = { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null };

  it("a brand with a profile here: @username, linked", () => {
    expect(brandMention({ ...brand, handle: "kilimo_ke" })).toEqual({
      text: "@kilimofresh",
      handle: "kilimo_ke",
    });
    expect(brandMention({ username: null, name: "Kilimo", handle: "kilimo_ke" })).toEqual({
      text: "@kilimo_ke",
      handle: "kilimo_ke",
    });
  });

  it("no profile here: the business name without @, so it never points at another account", () => {
    expect(brandMention(brand)).toEqual({ text: "Kilimo Fresh Ltd", handle: null });
    expect(partnershipLine(brand, "amina")).toBe("Kilimo Fresh Ltd × @amina");
  });

  it("no business name either: @username as text; neither: the creator alone, never 'Brand'", () => {
    expect(partnershipLine({ username: "duka", name: null, handle: null }, "amina")).toBe(
      "@duka × @amina",
    );
    expect(brandMention({ username: null, name: null, handle: null })).toBeNull();
    expect(partnershipLine({ username: null, name: null, handle: null }, "amina")).toBe("@amina");
  });

  it("reads as a paid partnership booked on SokoSauti", () => {
    expect(partnershipAria({ ...brand, handle: "kilimo_ke" }, "amina")).toBe(
      "Paid partnership between @kilimofresh and @amina, booked on SokoSauti. About this label",
    );
  });
});

describe("dates", () => {
  it("the month a booking was confirmed, and short dates with the year only when it isn't this year", () => {
    expect(bookedMonth("2026-11-03T09:00:00Z")).toBe("Nov 2026");
    const now = new Date("2026-11-10T09:00:00Z");
    expect(shortDate("2026-11-03T09:00:00Z", now)).toBe("3 Nov");
    expect(shortDate("2027-11-06T09:00:00Z", now)).toBe("6 Nov 2027");
    expect(shortDate(null, now)).toBe("");
  });
});
