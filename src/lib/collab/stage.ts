// The single source of truth for what each collab card says: one stage per
// booking, derived from the unchanged `derivePhase` plus the payout status,
// the payout account and post-link progress. Pure.

import { campaignCode } from "@/components/collab/escrow";
import type { EscrowStateRow } from "@/hooks/use-escrow-state";
import type { ListingGap } from "@/lib/billing/listing-readiness";
import type { Json } from "@/lib/collab.shared";
import { campaignEndMs, campaignEnded, deliverablesLine } from "./format";
import { body, displayRail } from "./money";
import { bookingSignals, linkTargetsTotal, type Booking } from "./model";

export { linkTargetsTotal, parseLinkTargets } from "./model";
export { campaignEnded } from "./format";

/** The payout account as the screen knows it once the query has settled. */
export type AcctState = "present" | "absent" | "error";

export type LinkProgress = {
  required: number;
  submitted: number;
  remaining: number;
  platforms: Array<{ platform: string; required: number; submitted: number }>;
};

export type StageCtx = {
  s: EscrowStateRow | null;
  acct: AcctState;
  links: LinkProgress | null;
  now: number;
};

export type Stage =
  | "returned"
  | "needs_account"
  | "needs_account_check"
  | "changes"
  | "ready"
  | "blocked_no_account"
  | "invite"
  | "links_missing"
  | "sending"
  | "queued"
  | "payout_preparing"
  | "payout_other"
  | "approved_releasing"
  | "delayed"
  | "in_review"
  | "awaiting_funding"
  | "checking"
  | "paid"
  | "paid_pi"
  | "released"
  | "declined"
  | "refunded"
  | "cancelled"
  | "ended_unfunded"
  | "invite_expired"
  | "completed_legacy";

export type CollabTab = "todo" | "waiting" | "done";
export type Tone = "accent" | "success" | "warning" | "danger" | "neutral" | "muted";

export type StageInfo = {
  tab: CollabTab;
  /** Lower comes first within the tab. */
  rank: number;
  tone: Tone;
  /** Journey rail position 1–5; 6 means every step is done (paid); null hides the rail. */
  step: number | null;
};

export const STAGES: Record<Stage, StageInfo> = {
  returned: { tab: "todo", rank: 0, tone: "danger", step: 5 },
  needs_account: { tab: "todo", rank: 1, tone: "warning", step: 5 },
  needs_account_check: { tab: "todo", rank: 2, tone: "warning", step: 5 },
  changes: { tab: "todo", rank: 3, tone: "warning", step: 3 },
  ready: { tab: "todo", rank: 4, tone: "success", step: 3 },
  blocked_no_account: { tab: "todo", rank: 5, tone: "warning", step: 2 },
  invite: { tab: "todo", rank: 6, tone: "accent", step: 1 },
  links_missing: { tab: "waiting", rank: 0, tone: "warning", step: 4 },
  sending: { tab: "waiting", rank: 1, tone: "success", step: 5 },
  queued: { tab: "waiting", rank: 2, tone: "success", step: 5 },
  payout_preparing: { tab: "waiting", rank: 2, tone: "success", step: 5 },
  payout_other: { tab: "waiting", rank: 2, tone: "neutral", step: 5 },
  approved_releasing: { tab: "waiting", rank: 3, tone: "success", step: 5 },
  delayed: { tab: "waiting", rank: 4, tone: "warning", step: 5 },
  in_review: { tab: "waiting", rank: 5, tone: "neutral", step: 4 },
  awaiting_funding: { tab: "waiting", rank: 6, tone: "neutral", step: 2 },
  checking: { tab: "waiting", rank: 7, tone: "neutral", step: null },
  paid: { tab: "done", rank: 0, tone: "success", step: 6 },
  paid_pi: { tab: "done", rank: 0, tone: "success", step: 6 },
  released: { tab: "done", rank: 0, tone: "muted", step: null },
  declined: { tab: "done", rank: 0, tone: "muted", step: null },
  refunded: { tab: "done", rank: 0, tone: "muted", step: null },
  cancelled: { tab: "done", rank: 0, tone: "muted", step: null },
  ended_unfunded: { tab: "done", rank: 0, tone: "muted", step: null },
  invite_expired: { tab: "done", rank: 0, tone: "muted", step: null },
  completed_legacy: { tab: "done", rank: 0, tone: "muted", step: null },
};

export const TABS: CollabTab[] = ["todo", "waiting", "done"];

/** The webhook row for a booking, by id or by its SS- campaign code. */
export function escrowRowFor(
  b: Pick<Booking, "id">,
  state: Map<string, EscrowStateRow>,
): EscrowStateRow | null {
  return state.get(b.id) ?? state.get(campaignCode(b.id)) ?? null;
}

/** `link.submit` is accepted only while the booking is accepted or in progress. */
export function canAddLinks(b: Booking): boolean {
  return linkTargetsTotal(b) > 0 && (b.status === "accepted" || b.status === "in_progress");
}

/** The relay's own escrow status snapshot (flat `escrow_status`), before any webhook merge. */
function relayEscrowStatus(b: Booking): string | null {
  const v = (b as Booking & { escrow_status?: unknown }).escrow_status;
  return typeof v === "string" ? v : null;
}

function releasedWithin(iso: string | null | undefined, now: number, ms: number): boolean {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && now - t < ms;
}

/** One stage per booking. The first match wins. */
export function collabStage(b: Booking, ctx: StageCtx): Stage {
  const { s, acct, links, now } = ctx;
  const phase = bookingSignals(b).phase; // unchanged derivePhase
  const p = b.payout?.status ?? null; // webhook payout_status
  const rail = displayRail(b, s);
  // Uploads close once the upload count is reached (SokoSauti sets the booking
  // to completed); derivePhase still says "ready" there.
  const delivered = phase === "awaiting_review" || (phase === "ready" && b.status === "completed");

  if (b.status === "pending") return campaignEnded(b.end_date, now) ? "invite_expired" : "invite";
  if (b.status === "declined") return "declined";
  if (phase === "refunded") return "refunded";
  if (b.status === "cancelled") return "cancelled";
  if (p === "paid") return "paid";
  if (p === "reversed") return "returned";
  if (p === "awaiting_payout_account") {
    return acct === "present"
      ? "queued"
      : acct === "absent"
        ? "needs_account"
        : "needs_account_check";
  }
  if (p === "processing" || p === "otp_required") return "sending";
  if (p === "failed") return "delayed";
  if (p) return "payout_other";
  if (phase === "paid") {
    if (rail === "pi") return "paid_pi";
    return releasedWithin(b.escrow?.released_at ?? s?.released_at, now, 86_400_000)
      ? "payout_preparing"
      : "released";
  }
  if (
    b.escrow?.status === "release_pending" ||
    relayEscrowStatus(b) === "release_pending" ||
    phase === "payment_processing"
  ) {
    return "approved_releasing";
  }
  if (phase === "action_needed") return "changes";
  if (delivered) {
    if (links && links.remaining > 0) return canAddLinks(b) ? "ready" : "links_missing";
    return "in_review";
  }
  if (phase === "ready") return "ready";
  // derivePhase ends a date-only end date at UTC midnight; SokoSauti accepts
  // funding until 23:59:59 UTC that day, so the collab stays in Waiting until then.
  if (phase === "ended_unfunded" && campaignEnded(b.end_date, now)) return "ended_unfunded";
  if (phase === "awaiting_funding" || phase === "ended_unfunded") {
    // Only Paystack can fund a campaign (SokoSauti's Pi funding is "coming
    // soon"), and Paystack refuses until the creator has a payout account.
    return acct === "absent" ? "blocked_no_account" : "awaiting_funding";
  }
  return b.status === "completed" ? "completed_legacy" : "checking";
}

export type CollabItem = { b: Booking; s: EscrowStateRow | null; stage: Stage };

const endKey = (b: Booking) => campaignEndMs(b.end_date) ?? Number.POSITIVE_INFINITY;
const timeKey = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** Every booking lands in exactly one tab; each tab is sorted for action. */
export function groupCollabs(items: readonly CollabItem[]): Record<CollabTab, CollabItem[]> {
  const out: Record<CollabTab, CollabItem[]> = { todo: [], waiting: [], done: [] };
  for (const item of items) out[STAGES[item.stage].tab].push(item);
  const byRank = (a: CollabItem, b: CollabItem) => STAGES[a.stage].rank - STAGES[b.stage].rank;
  out.todo.sort((a, b) => {
    const r = byRank(a, b);
    if (r !== 0) return r;
    if (a.stage === "invite" && b.stage === "invite") {
      return timeKey(a.b.created_at) - timeKey(b.b.created_at);
    }
    return endKey(a.b) - endKey(b.b);
  });
  out.waiting.sort((a, b) => byRank(a, b) || endKey(a.b) - endKey(b.b));
  out.done.sort(
    (a, b) => timeKey(b.b.updated_at ?? b.b.created_at) - timeKey(a.b.updated_at ?? a.b.created_at),
  );
  return out;
}

/** The first non-empty tab in the order To do → Waiting → Done. */
export function defaultTab(groups: Record<CollabTab, CollabItem[]>): CollabTab {
  return TABS.find((t) => groups[t].length > 0) ?? "todo";
}

/** "2 to do · 1 waiting", "All caught up", …; the 0-bookings line when there are none. */
export function summaryLine(groups: Record<CollabTab, CollabItem[]>): string {
  const todo = groups.todo.length;
  const waiting = groups.waiting.length;
  const done = groups.done.length;
  if (todo > 0 && waiting > 0) return `${todo} to do · ${waiting} waiting`;
  if (todo > 0) return `${todo} to do`;
  if (waiting > 0) return `All caught up · ${waiting} waiting`;
  if (done > 0) return "All caught up";
  return "Get booked by brands. Get paid to M-Pesa or bank.";
}

const cleanName = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  // The relay sends a literal "Brand" when the brand has no business name.
  return t && t !== "Brand" ? t : null;
};

/** The brand's display name, or null when no source has a real one. */
export function brandName(b: Booking, s: EscrowStateRow | null | undefined): string | null {
  return cleanName(b.brand_name) ?? cleanName(s?.brand_name) ?? cleanName(body(s)?.brand_company);
}

/** The collab's title: the campaign title, the brief's first line, or what to deliver. */
export function collabTitle(b: Booking, s: EscrowStateRow | null | undefined): string {
  const campaign = s?.campaign_title?.trim();
  if (campaign) return campaign;
  const firstLine = (b.brief ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  if (firstLine) return firstLine;
  return deliverablesLine(b.deliverables_breakdown, linkTargetsTotal(b)) ?? "Brand collab";
}

/** Post-link progress from a `links.list` response; null when it has no usable rows. */
export function linkSummary(j: Json | undefined): LinkProgress | null {
  const list = Array.isArray(j)
    ? j
    : j && typeof j === "object" && Array.isArray((j as Record<string, Json>).links)
      ? ((j as Record<string, Json>).links as Json[])
      : null;
  if (!list) return null;
  const num = (v: Json | undefined) => {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  const platforms = list.flatMap((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return [];
    const platform = typeof row.platform === "string" ? row.platform : null;
    const required = num(row.required);
    if (!platform || required <= 0) return [];
    return [{ platform, required, submitted: Math.min(required, num(row.submitted)) }];
  });
  const required = platforms.reduce((n, p) => n + p.required, 0);
  const submitted = platforms.reduce((n, p) => n + p.submitted, 0);
  return { required, submitted, remaining: Math.max(0, required - submitted), platforms };
}

export type SetupKey = "rates" | "payout" | "directory";
export type SetupStep = { key: SetupKey; state: "done" | "open" | "unknown" };

/**
 * The first-collab checklist. A step whose query is loading or errored is
 * "unknown": never shown as open, never counted as done.
 */
export function setupState(input: {
  rates: "loading" | "error" | "ready";
  priced: number;
  acct: AcctState | "loading";
  gaps: readonly ListingGap[];
}): { steps: SetupStep[]; done: number; open: SetupStep[]; allDone: boolean } {
  const steps: SetupStep[] = [
    {
      key: "rates",
      state: input.rates !== "ready" ? "unknown" : input.priced > 0 ? "done" : "open",
    },
    {
      key: "payout",
      state: input.acct === "present" ? "done" : input.acct === "absent" ? "open" : "unknown",
    },
    { key: "directory", state: input.gaps.length === 0 ? "done" : "open" },
  ];
  const open = steps.filter((s) => s.state === "open");
  const done = steps.filter((s) => s.state === "done").length;
  return { steps, done, open, allDone: done === steps.length };
}
