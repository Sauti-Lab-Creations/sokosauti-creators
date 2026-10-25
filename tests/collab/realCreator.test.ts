import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asBookings, mergeEscrowState } from "../../src/lib/collab/model";
import { moneySummary } from "../../src/lib/collab/money";
import { collabStage, groupCollabs, type AcctState } from "../../src/lib/collab/stage";
import { cardView } from "../../src/lib/collab/view";
import { MPESA } from "./fixtures/collab";
import { realCreatorBookings } from "./fixtures/realCreator";

// derivePhase reads Date.now(); each case pins the clock to its own moment.
beforeAll(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterAll(() => vi.useRealTimers());

function screenAt(iso: string, acct: AcctState = "present") {
  const now = Date.parse(iso);
  vi.setSystemTime(now);
  const bookings = mergeEscrowState(asBookings(realCreatorBookings(now)), new Map());
  const items = bookings.map((b) => ({
    b,
    s: null,
    stage: collabStage(b, { s: null, acct, now }),
  }));
  const g = groupCollabs(items);
  const short = (list: typeof items) => list.map((i) => i.b.id.slice(0, 8));
  return {
    now,
    items,
    counts: [g.todo.length, g.waiting.length, g.done.length],
    todo: short(g.todo),
    waiting: short(g.waiting),
    stageOf: (prefix: string) => items.find((i) => i.b.id.startsWith(prefix))!.stage,
    item: (prefix: string) => items.find((i) => i.b.id.startsWith(prefix))!,
  };
}

describe("the creator in the screenshot (real relay rows)", () => {
  it("shows 1 to do, 3 waiting and 21 done on 21 Oct, the counts her phone showed", () => {
    const s = screenAt("2026-10-21T09:00:00Z");
    expect(s.items).toHaveLength(25);
    expect(s.counts).toEqual([1, 3, 21]);
    expect(s.todo).toEqual(["749907ee"]);
    expect([...s.waiting].sort()).toEqual(["7b17a040", "d5de3af3", "efdd6c20"]);
  });

  it("keeps a collab in Waiting through its last day: SokoSauti takes funding until 23:59:59 UTC", () => {
    // 10:00 in Nairobi on 23 Oct, efdd6c20's end date. derivePhase already says
    // ended_unfunded (UTC midnight); the relay still accepts funding.
    const s = screenAt("2026-10-23T07:00:00Z");
    expect(s.stageOf("efdd6c20")).toBe("awaiting_funding");
    // The invite ended on 22 Oct, so it moved to Done.
    expect(s.stageOf("749907ee")).toBe("invite_expired");
    expect(s.counts).toEqual([0, 3, 22]);
  });

  it("moves it to Done once the end date has really passed", () => {
    const s = screenAt("2026-10-24T01:00:00Z");
    expect(s.stageOf("efdd6c20")).toBe("ended_unfunded");
    expect(s.counts).toEqual([0, 2, 23]);
  });

  it("an expired invite can still be declined, so SokoSauti stops showing it as unanswered", () => {
    const s = screenAt("2026-10-23T07:00:00Z");
    const v = cardView(s.item("749907ee"), { now: s.now, acct: "present", account: MPESA });
    expect(v.tab).toBe("done");
    expect([v.primary, v.secondary]).toEqual([null, "decline"]);
  });

  it("has no money to show: nothing paid, held or on the way", () => {
    const s = screenAt("2026-10-21T09:00:00Z");
    const m = moneySummary(s.items);
    expect(m.anyMoneyStage).toBe(false);
    expect(m.paid.lines).toEqual([]);
    expect(m.held.count + m.onTheWay.count + m.piPaid + m.piHeld).toBe(0);
  });

  it("without a payout account, her accepted collabs ask for one (Paystack is the only way in)", () => {
    const s = screenAt("2026-10-21T09:00:00Z", "absent");
    expect(s.stageOf("efdd6c20")).toBe("blocked_no_account");
    expect(s.stageOf("7b17a040")).toBe("blocked_no_account");
  });

  it("lists only feed deliverables, at the lowered price, once Story is dropped", () => {
    const s = screenAt("2026-10-21T09:00:00Z");
    const v = cardView(s.item("5e3c915a"), { now: s.now, acct: "present", account: MPESA });
    expect(v.deliverables).toBe("1 Photo · 3 Reels · 2 Videos · 2 Posts");
    expect(v.amount?.text).toMatch(/^KSh\s?8,000$/);
    const w = cardView(s.item("abbb5428"), { now: s.now, acct: "present", account: MPESA });
    expect(w.deliverables).toBe("1 Photo · 1 Reel · 1 Video · 1 Post");
    expect(w.amount?.text).toMatch(/^KSh\s?4,000$/);
  });

  it("never shows a rate or deal of $0 for her $1 test bookings and never reads a Pi quote as money", () => {
    const s = screenAt("2026-10-21T09:00:00Z");
    for (const i of s.items) {
      const v = cardView(i, { now: s.now, acct: "present", account: MPESA });
      expect(v.amount?.text ?? "").not.toMatch(/^\$0(\.|$)/);
      expect(v.amount?.text ?? "").not.toContain("π");
    }
  });
});
