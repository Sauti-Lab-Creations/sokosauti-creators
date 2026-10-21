// Real-shaped collab fixtures: relay rows as SokoSauti's `bookings.list` builds
// them (collabRelay.ts), and escrow-state rows as this app's
// /api/public/directory-collab handler folds pushed deliveries
// (directory-collab.server.ts). No personal data.
import type { EscrowStateRow } from "@/hooks/use-escrow-state";
import type { Json } from "@/lib/collab.shared";

export const NOW = Date.parse("2026-10-20T09:00:00+03:00");
const DAY = 86_400_000;
export const iso = (ms: number) => new Date(ms).toISOString();
export const daysAgo = (d: number) => iso(NOW - d * DAY);
export const hoursAgo = (h: number) => iso(NOW - h * 3_600_000);
/** A date-only value `offset` days from NOW, as Postgres `date` columns arrive. */
export const day = (offset: number) => new Date(NOW + offset * DAY).toISOString().slice(0, 10);

let n = 0;
export const id = () =>
  `5a${String(++n).padStart(6, "0")}-1d2e-4c3b-9a8f-${String(n).padStart(12, "0")}`;
export const code = (bookingId: string) => `SS-${bookingId.slice(0, 8).toUpperCase()}`;

type Row = Record<string, unknown>;
export type EscrowRow = Row & { status: string };

/** One influencer_bookings row plus the relay's enrichment (brand + collab_escrows). */
export function relayBooking(
  o: Row & { id?: string; status: string },
  escrow: EscrowRow | null = null,
  brand: { business_name: string | null; logo_url?: string | null } | null = {
    business_name: "Safari Sips",
  },
  now = NOW,
): Row {
  const r: Row = {
    id: o.id ?? id(),
    influencer_id: "00000000-0000-4000-8000-0000000000aa",
    brand_user_id: "b0000000-0000-4000-8000-000000000001",
    brief: "Weekend brunch reel",
    budget: 1000,
    currency: "USD",
    deliverables_description: "",
    start_date: day(-5),
    end_date: day(4),
    notes: null,
    created_at: daysAgo(6),
    updated_at: daysAgo(1),
    agreed_to_rate_card: true,
    deliverables_breakdown: { reel: { count: 1, unit_rate: 1000 } },
    agreed_amount: 1000,
    link_requirements: {},
    cancelled_at: null,
    cancelled_by: null,
    cancel_reason: null,
    ...o,
  };
  const end = r.end_date ? new Date(`${r.end_date}T23:59:59Z`).getTime() : null;
  const start = r.start_date ? new Date(`${r.start_date}T00:00:00Z`).getTime() : null;
  const msLeft = end === null ? null : Math.max(0, end - now);
  const funded =
    !!escrow && ["funded", "release_pending", "released"].includes(String(escrow.status));
  return {
    ...r,
    campaign_code: code(String(r.id)),
    brand_name: brand?.business_name || "Brand",
    brand_logo_url: brand?.logo_url ?? null,
    campaign_period: {
      start_date: r.start_date ?? null,
      end_date: r.end_date ?? null,
      days_total: start && end ? Math.max(1, Math.round((end - start) / DAY)) : null,
      days_remaining: msLeft === null ? null : Math.ceil(msLeft / DAY),
      hours_remaining: msLeft === null ? null : Math.floor(msLeft / 3_600_000),
      has_ended: msLeft === 0,
    },
    escrow_status: escrow ? String(escrow.status) : "not_funded",
    escrow_funded: funded,
    escrow_amount_pi: escrow ? Number(escrow.amount_pi ?? 0) : null,
    escrow_amount_usd: escrow ? Number(escrow.amount_usd ?? 0) : null,
    creator_payout_pi: escrow ? Number(escrow.creator_payout_pi ?? 0) : null,
    can_upload_deliverables: String(r.status) !== "declined" && funded && msLeft !== 0,
    creator_state:
      String(r.status) === "pending"
        ? "awaiting_your_response"
        : String(r.status) === "declined"
          ? "declined"
          : !funded
            ? "awaiting_brand_funding"
            : msLeft === 0
              ? "campaign_ended"
              : "deliver_now",
  };
}

export const relayList = (...bookings: Row[]): Json => ({ ok: true, bookings }) as unknown as Json;

export type Delivery = { event: string; body: Row; at?: number };

/** Folds pushed deliveries into a collab_escrow_state row the way the webhook handler does. */
export function escrowState(bookingId: string, deliveries: Delivery[]): EscrowStateRow {
  let prev: Row = {};
  for (const d of deliveries) {
    const p: Row = { booking_id: bookingId, campaign_code: code(bookingId), ...d.body };
    const num = (v: unknown) => (v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    const now = iso(d.at ?? NOW);
    const row: Row = {
      booking_id: bookingId,
      contract_ref: p.campaign_code ?? p.contract_ref ?? prev.contract_ref ?? null,
      campaign_title: p.campaign_title ?? prev.campaign_title ?? null,
      amount: num(p.amount ?? p.amount_pi) ?? prev.amount ?? null,
      currency:
        p.currency ??
        (p.creator_payout_usd != null ? "USD" : null) ??
        (p.creator_payout_kes != null ? "KES" : null) ??
        prev.currency ??
        null,
      rail: p.rail ?? p.funding_method ?? p.payment_method ?? p.network ?? prev.rail ?? null,
      brand_name: p.brand_name ?? prev.brand_name ?? null,
      booking_status: p.booking_status ?? prev.booking_status ?? null,
      deliverable_state: p.deliverable_status ?? prev.deliverable_state ?? null,
      payout_status: p.payout_status ?? prev.payout_status ?? null,
      payout_receipt: p.payout_receipt ?? prev.payout_receipt ?? null,
      payout_amount:
        num(
          p.payout_amount ?? p.creator_payout_usd ?? p.creator_payout_kes ?? p.creator_payout_pi,
        ) ??
        prev.payout_amount ??
        null,
      payout_failure_reason: prev.payout_failure_reason ?? null,
      raw: { event: d.event, ...p, sent_at: now },
      updated_at: now,
      funded_at: prev.funded_at ?? null,
      released_at: prev.released_at ?? null,
      refunded_at: prev.refunded_at ?? null,
      escrow_status: prev.escrow_status ?? p.escrow_status ?? "awaiting_funding",
      can_upload_deliverables: prev.can_upload_deliverables === true,
    };
    switch (d.event) {
      case "booking.cancelled":
        row.booking_status = "cancelled";
        row.can_upload_deliverables = false;
        break;
      case "escrow.funded":
        row.escrow_status = "funded";
        row.can_upload_deliverables = p.can_upload_deliverables ?? true;
        row.funded_at = typeof p.funded_at === "string" && p.funded_at ? p.funded_at : now;
        row.booking_status = p.booking_status ?? "in_progress";
        break;
      case "escrow.released":
        row.escrow_status = "released";
        row.can_upload_deliverables = false;
        row.released_at = now;
        break;
      case "escrow.refunded":
        row.escrow_status = "refunded";
        row.can_upload_deliverables = false;
        row.refunded_at = now;
        break;
      case "payout.updated": {
        const ok = [
          "awaiting_payout_account",
          "processing",
          "paid",
          "failed",
          "reversed",
          "otp_required",
        ];
        if (p.payout_status && ok.includes(String(p.payout_status)))
          row.payout_status = p.payout_status;
        if (p.reference) row.payout_receipt = p.reference;
        const minor = num(p.amount_minor);
        if (minor != null) row.payout_amount = minor / 100;
        if (p.currency && !row.currency) row.currency = p.currency;
        row.payout_failure_reason =
          p.error ?? (row.payout_status === "paid" ? null : row.payout_failure_reason);
        break;
      }
    }
    prev = row;
  }
  return prev as unknown as EscrowStateRow;
}

/** SokoSauti's pushes (escrowFiat.ts, escrow.ts, paystackTransfers.ts `notify`). */
export const push = {
  fiatFunded: (usd: number, kes: number, at?: number): Delivery => ({
    event: "escrow.funded",
    at,
    body: {
      escrow_status: "funded",
      escrow_funded: true,
      can_upload_deliverables: true,
      creator_state: "deliver_now",
      funding_method: "paystack",
      payout_rail: "paystack",
      creator_payout_kes: kes,
      creator_payout_usd: usd,
      funded_at: iso(at ?? NOW),
    },
  }),
  piFunded: (amountPi: number, payoutPi: number, at?: number): Delivery => ({
    event: "escrow.funded",
    at,
    body: {
      escrow_status: "funded",
      escrow_funded: true,
      can_upload_deliverables: true,
      creator_state: "deliver_now",
      amount_pi: amountPi,
      creator_payout_pi: payoutPi,
      network: "testnet",
      funded_at: iso(at ?? NOW),
    },
  }),
  /** The brand-side collab-escrow-sync re-push: Pi numbers even for a fiat escrow. */
  escrowSync: (amountPi: number, payoutPi: number, at?: number): Delivery => ({
    event: "escrow.funded",
    at,
    body: {
      escrow_status: "funded",
      escrow_funded: true,
      can_upload_deliverables: true,
      creator_state: "deliver_now",
      amount_pi: amountPi,
      creator_payout_pi: payoutPi,
      network: "testnet",
    },
  }),
  released: (payoutPi: number, at?: number): Delivery => ({
    event: "escrow.released",
    at,
    body: {
      escrow_status: "released",
      escrow_funded: true,
      can_upload_deliverables: false,
      creator_state: "paid",
      creator_payout_pi: payoutPi,
      platform_fee_pi: 0,
      auto: false,
    },
  }),
  refunded: (at?: number): Delivery => ({
    event: "escrow.refunded",
    at,
    body: {
      escrow_status: "refunded",
      escrow_funded: false,
      can_upload_deliverables: false,
      creator_state: "campaign_ended",
    },
  }),
  payout: (state: string, at?: number, kesMinor?: number): Delivery => ({
    event: "payout.updated",
    at,
    body: {
      payout_status: state,
      ...(kesMinor != null
        ? { reference: "ss-payout-SS-TEST", currency: "KES", amount_minor: kesMinor, error: null }
        : {}),
    },
  }),
};

/** The Map useEscrowState returns: by booking id and by upper-cased contract ref. */
export function stateMap(...rows: EscrowStateRow[]): Map<string, EscrowStateRow> {
  const m = new Map<string, EscrowStateRow>();
  for (const r of rows) {
    m.set(r.booking_id, r);
    if (r.contract_ref) m.set(r.contract_ref.toUpperCase(), r);
  }
  return m;
}

export const MPESA = {
  type: "mobile_money" as const,
  currency: "KES" as const,
  bank_name: "M-PESA",
  account_name: "Test Creator",
  account_last4: "4821",
  status: "verified",
  verified_at: "2026-09-30T14:35:08Z",
};
