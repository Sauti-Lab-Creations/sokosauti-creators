// The collab data model: the relay's bookings and rate card, parsed and merged
// with the webhook-pushed escrow state. Moved verbatim from the /collaborations
// route; the only additions are the display-only fields `deal_currency` and
// `link_targets` on a booking and `rawRateCurrency`. Nothing that feeds
// `bookingSignals` / `derivePhase` changed, so the SokoSauti app stays in sync.
import type { CollabContext } from "@/components/CreatePostSheet";
import {
  campaignCode,
  derivePhase,
  type DeliverableItem,
  type Escrow,
} from "@/components/collab/escrow";
import type { EscrowStateRow } from "@/hooks/use-escrow-state";
import type { Json } from "@/lib/collab.shared";

export type Currency = "USD";
export type RateRow = {
  photo_rate: number | null;
  reel_rate: number | null;
  video_rate: number | null;
  story_rate: number | null;
  post_rate: number | null;
  currency: Currency;
  pi_wallet_address: string | null;
  pi_wallet_network: "testnet" | "mainnet";
};
export type Payout = {
  status: string;
  receipt: string | null;
  amount: number | null;
  currency: string | null;
  reason: string | null;
};

export type Breakdown = Partial<
  Record<
    "photo" | "reel" | "video" | "story" | "post",
    { count: number; unit_rate: number; submitted?: number }
  >
>;
export type Booking = {
  id: string;
  brand_user_id: string;
  brand_name?: string | null;
  brand_logo_url?: string | null;
  brief: string;
  deliverables_description?: string | null;
  budget: number;
  currency: Currency;
  agreed_to_rate_card: boolean;
  agreed_amount: number | null;
  deliverables_breakdown: Breakdown | null;
  start_date: string | null;
  end_date: string | null;
  status: "pending" | "accepted" | "declined" | "in_progress" | "completed" | "cancelled";
  notes?: string | null;
  created_at: string;
  escrow?: Escrow | null;
  payout?: Payout | null;
  link_requirements?: Array<{ platform: string; required: number; submitted?: number }> | null;
  /** The booking's own currency as the relay sent it (uppercased), or null. Display only. */
  deal_currency: string | null;
  /** Post links the brand asked for, parsed from either relay shape. Display only. */
  link_targets: LinkTarget[];
  updated_at?: string | null;
  cancel_reason?: string | null;
  cancelled_by?: string | null;
};

export const DELIVERABLE_TYPES = ["photo", "reel", "video", "story", "post"] as const;
export type DType = (typeof DELIVERABLE_TYPES)[number];

export const STATUS_LABEL: Record<Booking["status"], string> = {
  pending: "INVITED",
  accepted: "ACCEPTED",
  in_progress: "IN PROGRESS",
  completed: "COMPLETED",
  declined: "DECLINED",
  cancelled: "CANCELLED",
};

export function asRateRow(j: Json): RateRow | null {
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const obj = j as Record<string, Json>;
  const r = (obj.rates as Json) ?? obj;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const o = r as Record<string, Json>;
  const num = (v: Json): number | null => (typeof v === "number" ? v : v == null ? null : null);
  return {
    photo_rate: num(o.photo_rate ?? null),
    reel_rate: num(o.reel_rate ?? null),
    video_rate: num(o.video_rate ?? null),
    story_rate: num(o.story_rate ?? null),
    post_rate: num(o.post_rate ?? null),
    currency: "USD",
    pi_wallet_address: typeof o.pi_wallet_address === "string" ? o.pi_wallet_address : null,
    pi_wallet_network: o.pi_wallet_network === "mainnet" ? "mainnet" : "testnet",
  };
}

// The directory relay may return escrow data either as a nested `escrow`
// object or as flat `escrow_*` columns on the booking. Accept both, and infer
// "funded" from on-chain evidence when a status string is missing.
export function normaliseEscrow(b: Record<string, Json>): Escrow | null {
  const nested = b.escrow;
  const hasNested = !!nested && typeof nested === "object" && !Array.isArray(nested);
  const src: Record<string, Json> = hasNested ? (nested as Record<string, Json>) : b;

  const str = (v: Json): string | null => (typeof v === "string" && v ? v : null);
  const num = (v: Json): number | null =>
    typeof v === "number"
      ? v
      : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))
        ? Number(v)
        : null;
  const bool = (v: Json): boolean => v === true;

  // `src.status` is the escrow status only inside a nested escrow object — on a
  // flat booking `status` is the BOOKING status and must never be read as escrow.
  const rawStatus =
    (hasNested ? str(src.status) : null) ?? str(src.escrow_status) ?? str(b.escrow_status);
  const fundedAt = str(src.funded_at) ?? str(b.escrow_funded_at) ?? str(b.funded_at);
  const fundTx = str(src.chain_fund_tx) ?? str(b.chain_fund_tx) ?? str(b.escrow_fund_tx);
  const settleTx = str(src.chain_settle_tx) ?? str(b.chain_settle_tx);
  const payoutTxid = str(src.payout_txid) ?? str(b.payout_txid) ?? str(b.txid);
  const releasedAt = str(src.released_at) ?? str(b.released_at);
  const fundedFlag = bool(src.escrow_funded) || bool(b.escrow_funded);
  const canUpload = bool(src.can_upload_deliverables) || bool(b.can_upload_deliverables);
  const creatorState = str(src.creator_state) ?? str(b.creator_state);

  const hasAny =
    rawStatus ||
    fundedAt ||
    fundTx ||
    num(src.amount_pi) != null ||
    num(b.escrow_amount_pi) != null ||
    fundedFlag ||
    canUpload ||
    creatorState;
  if (!hasAny) return null;

  const known = [
    "awaiting_funding",
    "awaiting_contract",
    "funded",
    "release_pending",
    "released",
    "refunded",
  ];
  let status = rawStatus && known.includes(rawStatus) ? (rawStatus as Escrow["status"]) : null;
  if (!status)
    status =
      releasedAt || settleTx
        ? "released"
        : fundedAt || fundTx || fundedFlag
          ? "funded"
          : "awaiting_funding";
  // On-chain funding evidence wins over a stale "awaiting" status from the relay.
  if (
    (fundedAt || fundTx || fundedFlag || canUpload) &&
    (status === "awaiting_funding" || status === "awaiting_contract")
  ) {
    status = "funded";
  }

  const rawItems = Array.isArray(b.deliverables)
    ? b.deliverables
    : Array.isArray(src.deliverables)
      ? src.deliverables
      : [];
  const items: DeliverableItem[] = rawItems.flatMap((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const o = raw as Record<string, Json>;
    const st = str(o.status) ?? "pending";
    const itemStatus: DeliverableItem["status"] =
      st === "approved" || st === "revision_requested" || st === "rejected" ? st : "pending";
    return [
      {
        id: str(o.id) ?? `${index}`,
        title: str(o.title),
        content_type: str(o.content_type),
        status: itemStatus,
        feedback: str(o.feedback) ?? str(o.review_notes) ?? str(o.brand_feedback),
        media_url: str(o.media_url),
      },
    ];
  });

  // The brand workspace tells us which rail funded the campaign. Never assume Pi.
  const rawRail = (
    str(src.funding_method) ??
    str(b.funding_method) ??
    str(src.rail) ??
    str(b.rail) ??
    str(src.payment_rail) ??
    str(b.payment_rail) ??
    ""
  ).toLowerCase();
  const currency = str(src.currency) ?? str(b.escrow_currency) ?? str(b.currency);
  const rail: Escrow["rail"] =
    rawRail === "pi"
      ? "pi"
      : rawRail
        ? "fiat"
        : currency && currency.toUpperCase() !== "PI"
          ? "fiat"
          : null;
  const amount =
    rail === "fiat"
      ? (num(src.amount) ?? num(b.amount) ?? num(b.agreed_amount) ?? num(b.budget))
      : (num(src.amount_pi) ?? num(b.escrow_amount_pi) ?? num(src.amount) ?? num(b.amount));

  return {
    status,
    rail,
    currency,
    amount_pi: amount,
    creator_payout_pi:
      rail === "fiat"
        ? (num(src.creator_payout) ??
          num(src.creator_payout_usd) ??
          num(src.creator_payout_kes) ??
          num(b.creator_payout))
        : (num(src.creator_payout_pi) ?? num(b.creator_payout_pi)),
    platform_fee_pi:
      rail === "fiat"
        ? (num(src.platform_fee) ??
          num(src.platform_fee_usd) ??
          num(src.platform_fee_kes) ??
          num(b.platform_fee))
        : (num(src.platform_fee_pi) ?? num(b.platform_fee_pi)),
    total_deliverables: num(src.total_deliverables) ?? num(b.total_deliverables),
    submitted_deliverables: num(src.submitted_deliverables) ?? num(b.submitted_deliverables),
    approved_deliverables: num(src.approved_deliverables) ?? num(b.approved_deliverables),
    network: src.network === "mainnet" ? "mainnet" : src.network === "testnet" ? "testnet" : null,
    funded_at: fundedAt,
    released_at: releasedAt,
    chain_fund_tx: fundTx,
    chain_settle_tx: settleTx,
    payout_txid: payoutTxid,
    creator_state: creatorState,
    can_upload: canUpload || fundedFlag,
    items,
  };
}

export function asBookings(j: Json): Booking[] {
  if (!j || typeof j !== "object" || Array.isArray(j)) return [];
  const list = (j as Record<string, Json>).bookings;
  if (!Array.isArray(list)) return [];
  return list
    .filter((b): b is Record<string, Json> => !!b && typeof b === "object" && !Array.isArray(b))
    .filter((b) => typeof b.id === "string")
    .map((b) => {
      const breakdownSource = b.deliverables_breakdown;
      const breakdown: Breakdown = {};
      if (
        breakdownSource &&
        typeof breakdownSource === "object" &&
        !Array.isArray(breakdownSource)
      ) {
        for (const type of DELIVERABLE_TYPES) {
          const item = breakdownSource[type];
          if (!item || typeof item !== "object" || Array.isArray(item)) continue;
          breakdown[type] = {
            count: typeof item.count === "number" ? item.count : 0,
            unit_rate: typeof item.unit_rate === "number" ? item.unit_rate : 0,
            submitted: typeof item.submitted === "number" ? item.submitted : 0,
          };
        }
      }

      const linkRequirements = Array.isArray(b.link_requirements)
        ? b.link_requirements.flatMap((item) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) return [];
            return [
              {
                platform: typeof item.platform === "string" ? item.platform : "social",
                required: typeof item.required === "number" ? item.required : 0,
                submitted: typeof item.submitted === "number" ? item.submitted : 0,
              },
            ];
          })
        : [];

      const escrow = normaliseEscrow(b);

      return {
        ...(b as unknown as Booking),
        brief: typeof b.brief === "string" ? b.brief : "",
        budget: typeof b.budget === "number" ? b.budget : 0,
        agreed_amount: typeof b.agreed_amount === "number" ? b.agreed_amount : null,
        currency: "USD" as Currency,
        deliverables_breakdown: breakdown,
        escrow,
        link_requirements: linkRequirements,
        deal_currency:
          typeof b.currency === "string" && /^[A-Za-z]{3}$/.test(b.currency.trim())
            ? b.currency.trim().toUpperCase()
            : null,
        link_targets: parseLinkTargets(b.link_requirements),
        status: (STATUS_LABEL as Record<string, string>)[String(b.status)]
          ? (b.status as Booking["status"])
          : "pending",
      };
    });
}

// Pi vs money, as relayed by the brand workspace. Anything that isn't Pi is fiat.
export function railOf(
  rail: string | null | undefined,
  currency: string | null | undefined,
): Escrow["rail"] {
  const r = (rail ?? "").toLowerCase();
  if (r === "pi") return "pi";
  if (r) return "fiat";
  const c = (currency ?? "").toUpperCase();
  if (!c) return null;
  return c === "PI" ? "pi" : "fiat";
}

// Webhook state (escrow.funded / released / refunded) pushed by the brand app
// always wins over the relay snapshot, which can lag behind on-chain funding.
export function mergeEscrowState(rows: Booking[], state: Map<string, EscrowStateRow>): Booking[] {
  if (state.size === 0) return rows;
  return rows.map((b) => {
    const s = state.get(b.id) ?? state.get(campaignCode(b.id));
    if (!s) return b;
    const pushed = (["funded", "released", "refunded"] as const).includes(
      s.escrow_status as "funded",
    )
      ? (s.escrow_status as Escrow["status"])
      : (b.escrow?.status ?? "awaiting_funding");
    // An explicit upload unlock from the brand app always means funded.
    const status: Escrow["status"] = s.can_upload_deliverables ? "funded" : pushed;
    const extra =
      s.raw && typeof s.raw === "object" && !Array.isArray(s.raw)
        ? (s.raw as Record<string, unknown>)
        : {};
    const numOf = (v: unknown): number | null => {
      const n = Number(v);
      return v != null && Number.isFinite(n) ? n : null;
    };
    const pushedFundingMethod =
      typeof extra.funding_method === "string"
        ? extra.funding_method
        : typeof extra.payment_method === "string"
          ? extra.payment_method
          : typeof extra.rail === "string"
            ? extra.rail
            : null;
    const pushedCurrency =
      s.currency ??
      (extra.creator_payout_usd != null ? "USD" : null) ??
      (extra.creator_payout_kes != null ? "KES" : null) ??
      b.escrow?.currency ??
      b.currency;
    const pushedRail =
      railOf(s.rail ?? pushedFundingMethod, pushedCurrency) ?? b.escrow?.rail ?? null;
    const bookingAmount = b.agreed_amount ?? b.budget;
    const pushedAmount =
      pushedRail === "fiat"
        ? (s.amount ?? numOf(extra.amount) ?? bookingAmount)
        : (numOf(extra.amount_pi ?? extra.amount) ?? s.amount ?? b.escrow?.amount_pi ?? null);
    const pushedPayout =
      pushedRail === "fiat"
        ? (s.payout_amount ??
          numOf(
            extra.creator_payout ??
              extra.creator_payout_usd ??
              extra.creator_payout_kes ??
              extra.payout_amount,
          ))
        : (numOf(extra.creator_payout_pi) ?? s.payout_amount);
    const pushedFee =
      pushedRail === "fiat"
        ? numOf(extra.platform_fee ?? extra.platform_fee_usd ?? extra.platform_fee_kes)
        : numOf(extra.platform_fee_pi);
    const escrow: Escrow = {
      ...(b.escrow ?? {
        amount_pi: null,
        creator_payout_pi: null,
        total_deliverables: null,
        submitted_deliverables: null,
        approved_deliverables: null,
        network: null,
        funded_at: null,
        items: [],
      }),
      status,
      creator_payout_pi:
        pushedPayout ?? (pushedRail === "fiat" ? null : b.escrow?.creator_payout_pi) ?? null,
      platform_fee_pi:
        pushedFee ?? (pushedRail === "fiat" ? null : b.escrow?.platform_fee_pi) ?? null,
      amount_pi: pushedAmount,
      payout_txid: typeof extra.txid === "string" ? extra.txid : (b.escrow?.payout_txid ?? null),
      creator_state:
        typeof extra.creator_state === "string"
          ? extra.creator_state
          : (b.escrow?.creator_state ?? null),
      can_upload: s.can_upload_deliverables || b.escrow?.can_upload === true,
      funded_at: s.funded_at ?? b.escrow?.funded_at ?? null,
      released_at: s.released_at ?? b.escrow?.released_at ?? null,
      // The pushed rail/currency is the freshest truth about how this was funded.
      rail: pushedRail,
      currency: pushedCurrency,
    };
    const payout = s.payout_status
      ? {
          status: s.payout_status,
          receipt: s.payout_receipt,
          amount: s.payout_amount,
          currency: s.currency,
          reason: s.payout_failure_reason,
        }
      : (b.payout ?? null);
    return { ...b, escrow, payout };
  });
}

// Everything a card needs to classify a booking into a lifecycle phase.
// Everything BookingCard needs to classify a booking into a lifecycle bucket,
// hoisted so the page can group + sort cards by the same live phase.
export function bookingSignals(b: Booking) {
  const escrow = b.escrow ?? null;
  const bd = b.deliverables_breakdown ?? {};
  const itemsRequired = DELIVERABLE_TYPES.reduce((n, t) => n + (bd[t]?.count ?? 0), 0);
  const linksRequired = (b.link_requirements ?? []).reduce((n, l) => n + (l.required ?? 0), 0);
  const linksSubmitted = (b.link_requirements ?? []).reduce((n, l) => n + (l.submitted ?? 0), 0);
  const items = escrow?.items ?? [];
  const breakdownSubmitted = DELIVERABLE_TYPES.reduce(
    (n, t) => n + Math.min(bd[t]?.submitted ?? 0, bd[t]?.count ?? 0),
    0,
  );
  const submitted = Math.max(
    escrow?.submitted_deliverables ?? 0,
    escrow?.approved_deliverables ?? 0,
    items.length,
    breakdownSubmitted,
  );
  const itemsRemaining = Math.max(0, itemsRequired + linksRequired - submitted - linksSubmitted);
  const phase = derivePhase({ escrow, itemsRequired, itemsRemaining, endDate: b.end_date });
  return {
    escrow,
    bd,
    itemsRequired,
    linksRequired,
    linksSubmitted,
    items,
    submitted,
    itemsRemaining,
    phase,
  };
}

/** The CreatePostSheet collab context for a booking. Moved verbatim from the route. */
export function collabContextFor(publishFor: Booking): CollabContext {
  const remaining = (Object.keys(publishFor.deliverables_breakdown ?? {}) as DType[]).filter(
    (t) => (publishFor.deliverables_breakdown?.[t]?.count ?? 0) > 0,
  );
  const firstType: DType = remaining[0] ?? "photo";
  const toPost = (t: DType): "Video" | "Reel" | "Photo" | "Post" =>
    t === "reel"
      ? "Reel"
      : t === "video" || t === "story"
        ? "Video"
        : t === "post"
          ? "Post"
          : "Photo";
  const allowed = Array.from(new Set(remaining.map(toPost)));
  const collab: CollabContext = {
    bookingId: publishFor.id,
    campaignCode: `SS-${publishFor.id.slice(0, 8).toUpperCase()}`,
    brandName: publishFor.brand_name ?? "Brand",
    contentType: firstType,
    allowedTypes: allowed.length ? allowed : undefined,
  };
  return collab;
}

export type LinkTarget = { platform: string; required: number };

/**
 * The post links a booking asks for. SokoSauti stores `link_requirements` as an
 * object (`{ instagram: 2, story: 1 }`); older relays sent an array of
 * `{ platform, required }`. Accept both. Display only: `bookingSignals` still
 * reads `link_requirements` exactly as before.
 */
export function parseLinkTargets(v: Json | undefined): LinkTarget[] {
  const count = (n: Json | undefined): number => {
    const x =
      typeof n === "number" ? n : typeof n === "string" && n.trim() !== "" ? Number(n) : NaN;
    return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
  };
  if (Array.isArray(v)) {
    return v.flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const platform = typeof item.platform === "string" ? item.platform : null;
      const required = count(item.required);
      return platform && required > 0 ? [{ platform, required }] : [];
    });
  }
  if (v && typeof v === "object") {
    return Object.entries(v).flatMap(([platform, n]) => {
      const required = count(n);
      return required > 0 ? [{ platform, required }] : [];
    });
  }
  return [];
}

/** Total post links a booking asks for. */
export function linkTargetsTotal(b: Pick<Booking, "link_targets">): number {
  return (b.link_targets ?? []).reduce((n, t) => n + t.required, 0);
}

/** The rate card's own currency exactly as SokoSauti stored it (`rates.currency`), or null. */
export function rawRateCurrency(j: Json | undefined): string | null {
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const obj = j as Record<string, Json>;
  const r = (obj.rates as Json) ?? obj;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const c = (r as Record<string, Json>).currency;
  return typeof c === "string" && /^[A-Za-z]{3}$/.test(c.trim()) ? c.trim().toUpperCase() : null;
}

/** The rate card the route falls back to while nothing is saved (unchanged default). */
export const EMPTY_RATE_ROW: RateRow = {
  photo_rate: null,
  reel_rate: null,
  video_rate: null,
  story_rate: null,
  post_rate: null,
  currency: "USD",
  pi_wallet_address: null,
  pi_wallet_network: "testnet",
};
