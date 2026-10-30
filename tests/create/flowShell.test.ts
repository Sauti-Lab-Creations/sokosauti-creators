// The flow shell's decisions (src/components/create/flowShell.ts): holding +, dragging the launcher
// down, the launcher's brand work, the composer state on screen and how a live post is announced.
import { describe, expect, it } from "vitest";
import { CLOSED, LAUNCHER } from "../../src/components/create/createMachine";
import {
  BRAND_WORK_MAX,
  HOLD_MS,
  brandWork,
  brandWorkKey,
  composerFlowOf,
  createHold,
  dragDismisses,
  liveFeedback,
  uploadsOpen,
  type HoldPointer,
  type HoldTimers,
} from "../../src/components/create/flowShell";
import type { ComposingFlow, ReadingFlow } from "../../src/components/create/types";
import type { Booking } from "../../src/lib/collab/model";
import { draft } from "./fixtures";

// ---- Holding + ----

function fakeTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  const timers: HoldTimers = {
    set: (run) => {
      const id = next++;
      pending.set(id, run);
      return id;
    },
    clear: (id) => {
      pending.delete(id as number);
    },
  };
  return {
    timers,
    /** Runs every timer still pending (the 450 ms passing). */
    elapse: () => {
      const runs = [...pending.values()];
      pending.clear();
      runs.forEach((r) => r());
    },
    pending: () => pending.size,
  };
}

const RECT = { left: 300, top: 700, right: 356, bottom: 756 };
const at = (x: number, y: number, over: Partial<HoldPointer> = {}): HoldPointer => ({
  pointerId: 1,
  pointerType: "touch",
  clientX: x,
  clientY: y,
  ...over,
});

function setupHold() {
  const t = fakeTimers();
  let ticks = 0;
  const hold = createHold({ onThreshold: () => ticks++, timers: t.timers });
  return { hold, t, ticks: () => ticks };
}

describe("holding +", () => {
  it("is 450 ms", () => {
    expect(HOLD_MS).toBe(450);
  });

  it("held past the threshold and lifted on +: opens the picker, and the click is swallowed", () => {
    const { hold, t, ticks } = setupHold();
    hold.down(at(320, 720));
    expect(ticks()).toBe(0);
    t.elapse();
    expect(ticks()).toBe(1);
    expect(hold.up(at(322, 724), RECT)).toBe(true);
    expect(hold.consumeClick()).toBe(true);
    expect(hold.consumeClick()).toBe(false);
  });

  it("a quick tap is a plain tap: no hold, the click goes through", () => {
    const { hold, t, ticks } = setupHold();
    hold.down(at(320, 720));
    expect(hold.up(at(320, 720), RECT)).toBe(false);
    expect(t.pending()).toBe(0);
    expect(ticks()).toBe(0);
    expect(hold.consumeClick()).toBe(false);
  });

  it("moving more than 10 px aborts it", () => {
    const { hold, t, ticks } = setupHold();
    hold.down(at(320, 720));
    expect(hold.move(at(326, 726))).toBe(false);
    expect(hold.move(at(320, 740))).toBe(true);
    t.elapse();
    expect(ticks()).toBe(0);
    expect(hold.up(at(320, 740), RECT)).toBe(false);
  });

  it("lifting outside + after the threshold does nothing, and swallows a stray click", () => {
    const { hold, t } = setupHold();
    hold.down(at(320, 720));
    t.elapse();
    expect(hold.up(at(200, 500), RECT)).toBe(false);
    expect(hold.consumeClick()).toBe(true);
  });

  it("pointercancel after the threshold aborts and swallows the click", () => {
    const { hold, t } = setupHold();
    hold.down(at(320, 720));
    t.elapse();
    hold.cancel();
    expect(hold.consumeClick()).toBe(true);
  });

  it("a mouse or pen never holds", () => {
    const { hold, t, ticks } = setupHold();
    hold.down(at(320, 720, { pointerType: "mouse" }));
    expect(t.pending()).toBe(0);
    t.elapse();
    expect(ticks()).toBe(0);
    expect(hold.up(at(320, 720, { pointerType: "mouse" }), RECT)).toBe(false);
  });

  it("the next press clears a swallow that no click used", () => {
    const { hold, t } = setupHold();
    hold.down(at(320, 720));
    t.elapse();
    hold.up(at(10, 10), RECT);
    hold.down(at(320, 720));
    hold.up(at(320, 720), RECT);
    expect(hold.consumeClick()).toBe(false);
  });

  it("another finger doesn't end the hold", () => {
    const { hold, t } = setupHold();
    hold.down(at(320, 720));
    t.elapse();
    expect(hold.move(at(100, 100, { pointerId: 2 }))).toBe(false);
    expect(hold.up(at(320, 720, { pointerId: 2 }), RECT)).toBe(false);
    expect(hold.up(at(320, 720), RECT)).toBe(true);
  });
});

// ---- Dragging the launcher ----

describe("dragging the launcher down", () => {
  it("dismisses past 30% of its height", () => {
    expect(dragDismisses({ dy: 99, height: 328, velocity: 0 })).toBe(true);
    expect(dragDismisses({ dy: 98, height: 328, velocity: 0 })).toBe(false);
  });

  it("dismisses when flung faster than 0.5 px/ms, whatever the distance", () => {
    expect(dragDismisses({ dy: 20, height: 328, velocity: 0.6 })).toBe(true);
    expect(dragDismisses({ dy: 20, height: 328, velocity: 0.5 })).toBe(false);
  });

  it("an upward drag never dismisses", () => {
    expect(dragDismisses({ dy: 0, height: 328, velocity: 2 })).toBe(false);
  });
});

// ---- Brand work ----

let seq = 0;
function booking(over: Partial<Booking> = {}): Booking {
  seq++;
  return {
    id: `5a00000${seq}-1d2e-4c3b-9a8f-00000000000${seq}`,
    brand_user_id: "brand",
    brand_name: "Safaricom",
    brief: "Launch",
    budget: 100,
    currency: "USD",
    agreed_to_rate_card: true,
    agreed_amount: 100,
    deliverables_breakdown: { reel: { count: 2, unit_rate: 50 } },
    start_date: null,
    end_date: "2026-11-10",
    status: "in_progress",
    created_at: `2026-10-0${(seq % 9) + 1}T10:00:00Z`,
    escrow: {
      status: "funded",
      amount: 100,
      creator_payout: 90,
      total_deliverables: 2,
      submitted_deliverables: 0,
      approved_deliverables: 0,
      funded_at: "2026-10-20T10:00:00Z",
      released_at: null,
      can_upload: true,
      items: [],
    },
    deal_currency: "USD",
    ...over,
  };
}

describe("brand work in the launcher", () => {
  it("shares the Collabs page's bookings query", () => {
    expect(brandWorkKey("u1")).toEqual(["collab", "bookings", "u1"]);
  });

  it("offers a funded booking with items left: its type, brand, code and count", () => {
    const b = booking({ brand_name: "Safaricom" });
    const { items, more } = brandWork([b]);
    expect(more).toBe(false);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: "Reel", left: 2, count: 2 });
    expect(items[0].collab).toMatchObject({
      bookingId: b.id,
      brandName: "Safaricom",
      campaignCode: `SS-${b.id.slice(0, 8).toUpperCase()}`,
      allowedTypes: ["Reel"],
    });
  });

  it("names the first type that still has items left", () => {
    const b = booking({
      deliverables_breakdown: {
        reel: { count: 1, unit_rate: 50, submitted: 1 },
        photo: { count: 2, unit_rate: 20 },
      },
    });
    const [item] = brandWork([b]).items;
    expect(item.type).toBe("Photo");
    expect(item).toMatchObject({ left: 2, count: 3 });
  });

  it("leaves out bookings that are done, unfunded, refunded, released or not under way", () => {
    const done = booking({
      deliverables_breakdown: { reel: { count: 1, unit_rate: 50, submitted: 1 } },
    });
    const unfunded = booking({
      escrow: {
        ...booking().escrow!,
        status: "awaiting_funding",
        can_upload: false,
        funded_at: null,
      },
    });
    const refunded = booking({ escrow: { ...booking().escrow!, status: "refunded" } });
    const released = booking({
      escrow: { ...booking().escrow!, status: "released", released_at: "2026-10-25T10:00:00Z" },
    });
    const invited = booking({ status: "pending" });
    const noEscrow = booking({ escrow: null });
    expect(brandWork([done, unfunded, refunded, released, invited, noEscrow]).items).toEqual([]);
    expect(uploadsOpen(booking())).toBe(true);
  });

  it("funded but without can_upload still counts until released", () => {
    const b = booking({ escrow: { ...booking().escrow!, can_upload: false } });
    expect(uploadsOpen(b)).toBe(true);
  });

  it("shows the two that end soonest, and asks for the Collabs link when more are owed", () => {
    const late = booking({ end_date: "2026-12-01" });
    const soon = booking({ end_date: "2026-11-01" });
    const open = booking({ end_date: null });
    const mid = booking({ end_date: "2026-11-15" });
    const { items, more } = brandWork([late, open, mid, soon]);
    expect(BRAND_WORK_MAX).toBe(2);
    expect(items.map((i) => i.booking.id)).toEqual([soon.id, mid.id]);
    expect(more).toBe(true);
  });
});

// ---- The composer on screen ----

describe("the composer state on screen", () => {
  const composing: ComposingFlow = {
    s: "composing",
    from: "launcher",
    draft: draft(),
    layer: null,
    problem: null,
    empty: false,
    card: null,
    mixed: null,
  };
  const reading: ReadingFlow = {
    s: "reading",
    intent: "upload",
    from: "launcher",
    files: [],
    collab: null,
    composer: null,
  };

  it("reading and composing render themselves", () => {
    expect(composerFlowOf(reading, null)).toBe(reading);
    expect(composerFlowOf(composing, null)).toBe(composing);
  });

  it("a picker opened from the composer keeps the composer under it", () => {
    const picking = {
      s: "picking" as const,
      intent: "append" as const,
      from: "composer" as const,
      collab: null,
      launcher: null,
      composer: composing,
    };
    expect(composerFlowOf(picking, null)).toBe(composing);
    expect(composerFlowOf({ ...picking, from: "launcher", composer: null }, composing)).toBeNull();
  });

  it("the handoff shows the last composer while the thumbnail flies", () => {
    expect(composerFlowOf({ s: "handoff", draft: draft(), from: "launcher" }, composing)).toBe(
      composing,
    );
  });

  it("the launcher and a closed flow have none", () => {
    expect(composerFlowOf(LAUNCHER, composing)).toBeNull();
    expect(composerFlowOf(CLOSED, composing)).toBeNull();
  });
});

// ---- The live moment ----

describe("how a live post is announced outside the posting row", () => {
  it("a first post ever opens the first-post sheet, even with the row on screen", () => {
    expect(liveFeedback("live", { wasFirstPost: true }, false)).toBe("first");
    expect(liveFeedback("live", { wasFirstPost: true }, true)).toBe("first");
  });

  it("otherwise the Live card, unless home's posting row turns into JustPosted itself", () => {
    expect(liveFeedback("live", { wasFirstPost: false }, false)).toBe("card");
    expect(liveFeedback("live", { wasFirstPost: false }, true)).toBeNull();
  });

  it("posted but not sent to the brand: the Live card's unsent variant", () => {
    expect(liveFeedback("unsent", { wasFirstPost: false }, false)).toBe("card");
    expect(liveFeedback("unsent", { wasFirstPost: true }, false)).toBe("card");
  });

  it("paused and failed jobs have no live moment", () => {
    expect(liveFeedback("paused", { wasFirstPost: false }, false)).toBeNull();
    expect(liveFeedback("failed", { wasFirstPost: true }, false)).toBeNull();
  });
});
