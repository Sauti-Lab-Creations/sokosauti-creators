// The label's parts as fans see them (src/components/PaidLabel.tsx, AD-SPEC 2.1 and 2.2), rendered
// to markup: "@brand × @creator" with each name its own button (the brand's only when it has a
// profile here) and "Paid partnership" with its accessible name; a Brand deal muted and without a
// shield; the grid's chip; nothing for a post with no label.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => () => {} }));
vi.mock("../src/components/report/ReportSheet", () => ({ ReportSheet: () => null }));

const { FeedPaidHeader, VideoPaidHandle, VideoPaidLabel, DetailPaidRow, TilePaidChip } =
  await import("../src/components/PaidLabel");
import type { PaidLabel } from "../src/lib/paidLabel";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
const booked = (handle: string | null = "kilimo_ke"): PaidLabel => ({
  kind: "booked",
  brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle },
  since: "2026-11-03T09:00:00Z",
});
const creator = { handle: "amina", verified: false };
const header = (label: PaidLabel, location?: string) =>
  renderToStaticMarkup(
    createElement(FeedPaidHeader, {
      label,
      creator,
      displayName: "Amina Wanjiru",
      postId: "p1",
      postName: "Kitenge reel",
      location,
      onProfile: () => {},
    }),
  );

describe("the Home card's header", () => {
  it("a booked post: @brand × @creator, each a button, then the shield and Paid partnership", () => {
    const html = header(booked());
    expect(text(html)).toBe("@kilimofresh × @amina Paid partnership");
    expect(html.match(/<button/g)).toHaveLength(3);
    expect(html).toContain(
      'aria-label="Paid partnership between @kilimofresh and @amina, booked on SokoSauti. About this label"',
    );
  });

  it("a brand with no profile here is its business name, not a button and without @", () => {
    const html = header(booked(null));
    expect(text(html)).toBe("Kilimo Fresh Ltd × @amina Paid partnership");
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it("a Brand deal: the creator's name, then @creator · Brand deal · brand, no shield", () => {
    const html = header({ kind: "deal", brand: "Java House" });
    expect(text(html)).toBe("Amina Wanjiru @amina · Brand deal · Java House");
    expect(html).not.toContain("Paid partnership");
  });

  it("no label: the plain header, with the location when there is one", () => {
    expect(text(header(null))).toBe("Amina Wanjiru @amina");
    expect(text(header(null, "Nairobi"))).toBe("Amina Wanjiru @amina · Nairobi");
    expect(text(header({ kind: "deal", brand: "Java House" }, "Nairobi"))).toBe(
      "Amina Wanjiru @amina · Nairobi · Brand deal · Java House",
    );
  });
});

describe("Videos, the post detail and the grid", () => {
  it("Videos: the handle row and the pill", () => {
    expect(
      text(renderToStaticMarkup(createElement(VideoPaidHandle, { label: booked(), creator }))),
    ).toBe("@kilimofresh × @amina");
    const pill = renderToStaticMarkup(
      createElement(VideoPaidLabel, { label: booked(), creator, postId: "p1", postName: "x" }),
    );
    expect(text(pill)).toBe("Paid partnership");
    const deal = renderToStaticMarkup(
      createElement(VideoPaidLabel, {
        label: { kind: "deal", brand: "Java House" },
        creator,
        postId: "p1",
        postName: "x",
      }),
    );
    expect(text(deal)).toBe("Brand deal · Java House");
  });

  it("the detail row: Paid partnership, @brand × @creator · Booked on SokoSauti · Nov 2026", () => {
    const html = renderToStaticMarkup(
      createElement(DetailPaidRow, {
        label: booked(),
        creatorHandle: "amina",
        postId: "p1",
        postName: "x",
      }),
    );
    expect(text(html)).toBe(
      "Paid partnership @kilimofresh × @amina · Booked on SokoSauti · Nov 2026",
    );
    const deal = renderToStaticMarkup(
      createElement(DetailPaidRow, {
        label: { kind: "deal", brand: "Java House" },
        creatorHandle: "amina",
        postId: "p1",
        postName: "x",
      }),
    );
    expect(text(deal)).toBe("Brand deal · Java House Added by @amina");
  });

  it("a Brand deal that matches one of the creator's bookings is never put in their mouth", () => {
    const label: PaidLabel = { kind: "deal", brand: "Kilimo Fresh Ltd", fromBooking: true };
    const row = renderToStaticMarkup(
      createElement(DetailPaidRow, { label, creatorHandle: "amina", postId: "p1", postName: "x" }),
    );
    expect(text(row)).toBe("Brand deal · Kilimo Fresh Ltd Not checked by SokoSauti");
    expect(row).toContain('aria-label="Brand deal with Kilimo Fresh Ltd. About this label"');
    const html = header(label);
    expect(text(html)).toBe("Amina Wanjiru @amina · Brand deal · Kilimo Fresh Ltd");
    expect(html).not.toContain("added by");
    const own = renderToStaticMarkup(
      createElement(DetailPaidRow, {
        label: { kind: "deal", brand: "Java House" },
        creatorHandle: "amina",
        postId: "p1",
        postName: "x",
      }),
    );
    expect(own).toContain(
      'aria-label="Brand deal with Java House, added by @amina. About this label"',
    );
  });

  it("the grid chip: PAID with a shield, a muted Brand deal, or nothing", () => {
    expect(text(renderToStaticMarkup(createElement(TilePaidChip, { label: booked() })))).toBe(
      "Paid partnership",
    );
    expect(
      text(
        renderToStaticMarkup(createElement(TilePaidChip, { label: { kind: "deal", brand: "x" } })),
      ),
    ).toBe("Brand deal");
    expect(renderToStaticMarkup(createElement(TilePaidChip, { label: null }))).toBe("");
  });
});
