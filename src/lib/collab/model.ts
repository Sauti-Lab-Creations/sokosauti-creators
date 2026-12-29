// The collab data model: the relay's bookings and rate card, parsed and merged
// with the webhook-pushed escrow state. Moved from the /collaborations route,
// with the display-only `deal_currency` and `rawRateCurrency` added. Collabs
// are SokoSauti-feed only: the retired post links (`link_requirements`) and
// the retired Story type (an old `story` breakdown key or `story_rate`) are
// dropped on purpose, as SokoSauti no longer counts them.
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
  post_rate: number | null;
  currency: Currency;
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
    "photo" | "reel" | "video" | "post",
    { count: number; unit_rate: number; submitted?: number }
  >
>;
/** Who booked, as SokoSauti names them (bookings.list `brand`, SokoSauti phase 1a). */
export type BookingBrand = {
  user_id: string | null;
  username: string | null;
  business_name: string | null;
  logo_url: string | null;
  /**
   * The handle of the brand's SokoSauti Creators profile, when it has one: set by this app's
   * listBookingsForUser (brandHandles), never by SokoSauti. Missing when the lookup failed.
   */
  profile_handle?: string | null;
};

/**
 * The brand ad licence a booking carries (bookings.list `ad_terms`, SokoSauti phase 2): the version
 * the brand's booking sheet showed, its months and its text, and when the creator agreed. Null when
 * the booking carries none (sent before the licence, or by a SokoSauti that doesn't send it): then
 * the old one-tap accept stays. The text keeps its paragraph breaks (licence v2 has four).
 */
export type AdTerms = {
  version: string;
  months: number;
  summary: string;
  creatorAcceptedAt: string | null;
  /**
   * Whether the version is still the newest in force (licence v2): false when SokoSauti says it was
   * superseded, so the creator can't agree to it any more. Null when SokoSauti didn't say (an older
   * SokoSauti, or its read failed), which counts as current.
   */
  current: boolean | null;
};

export function adTermsOf(v: Json | undefined): AdTerms | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const version = typeof v.version === "string" && /^v\d{1,3}$/.test(v.version) ? v.version : null;
  const months =
    typeof v.months === "number" && Number.isInteger(v.months) && v.months >= 1 && v.months <= 60
      ? v.months
      : null;
  // SokoSauti's ad_licence_terms keeps 40 to 1,500 characters; anything else isn't its licence.
  const summary =
    typeof v.summary === "string" && v.summary.trim().length >= 40 && v.summary.length <= 1500
      ? v.summary.trim()
      : null;
  if (!version || !months || !summary) return null;
  return {
    version,
    months,
    summary,
    creatorAcceptedAt: typeof v.creator_accepted_at === "string" ? v.creator_accepted_at : null,
    current: typeof v.current === "boolean" ? v.current : null,
  };
}

export type Booking = {
  id: string;
  brand_user_id: string;
  brand_name?: string | null;
  brand_logo_url?: string | null;
  brand?: BookingBrand | null;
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
  /** The booking's own currency as the relay sent it (uppercased), or null. Display only. */
  deal_currency: string | null;
  updated_at?: string | null;
  cancel_reason?: string | null;
  cancelled_by?: string | null;
  /** The brand ad licence to agree to when accepting, or null (the old one-tap accept). */
  ad_terms: AdTerms | null;
  /** SokoSauti's raw licence version on the booking (kept from bookings.list), when it sent it. */
  ad_licence_version?: string | null;
  /** SokoSauti couldn't read the licence of a booking that carries one (bookings.list). */
  ad_terms_unavailable?: boolean;
};

export const DELIVERABLE_TYPES = ["photo", "reel", "video", "post"] as const;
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
    post_rate: num(o.post_rate ?? null),
    currency: "USD",
  };
}

/**
 * A money field in the escrow's own currency: `base` itself, else its `_usd` or
 * `_kes` twin when that is the currency. Never a figure in another currency.
 */
function inCurrency<T>(
  o: Record<string, T>,
  base: string,
  currency: string | null | undefined,
): T | undefined {
  const code = (currency ?? "").trim().toLowerCase();
  return o[base] ?? (code === "usd" || code === "kes" ? o[`${base}_${code}`] : undefined);
}

// The directory relay may return escrow data either as a nested `escrow`
// object or as flat `escrow_*` columns on the booking. Accept both, and infer
// "funded" from the funding date or flag when a status string is missing.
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
  const releasedAt = str(src.released_at) ?? str(b.released_at);
  const fundedFlag = bool(src.escrow_funded) || bool(b.escrow_funded);
  const canUpload = bool(src.can_upload_deliverables) || bool(b.can_upload_deliverables);
  const creatorState = str(src.creator_state) ?? str(b.creator_state);

  const hasAny = rawStatus || fundedAt || fundedFlag || canUpload || creatorState;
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
    status = releasedAt ? "released" : fundedAt || fundedFlag ? "funded" : "awaiting_funding";
  // Funding evidence wins over a stale "awaiting" status from the relay.
  if (
    (fundedAt || fundedFlag || canUpload) &&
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

  const rawRail =
    str(src.funding_method) ??
    str(b.funding_method) ??
    str(src.rail) ??
    str(b.rail) ??
    str(src.payment_rail) ??
    str(b.payment_rail);
  const currency = str(src.currency) ?? str(b.escrow_currency) ?? str(b.currency);

  return {
    status,
    rail: railOf(rawRail, currency),
    currency,
    amount: num(src.amount) ?? num(b.amount) ?? num(b.agreed_amount) ?? num(b.budget),
    creator_payout:
      num(inCurrency(src, "creator_payout", currency) ?? null) ?? num(b.creator_payout),
    platform_fee: num(inCurrency(src, "platform_fee", currency) ?? null) ?? num(b.platform_fee),
    total_deliverables: num(src.total_deliverables) ?? num(b.total_deliverables),
    submitted_deliverables: num(src.submitted_deliverables) ?? num(b.submitted_deliverables),
    approved_deliverables: num(src.approved_deliverables) ?? num(b.approved_deliverables),
    funded_at: fundedAt,
    released_at: releasedAt,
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

      const escrow = normaliseEscrow(b);

      const { link_requirements: _retired, ...rest } = b;
      return {
        ...(rest as unknown as Booking),
        brief: typeof b.brief === "string" ? b.brief : "",
        budget: typeof b.budget === "number" ? b.budget : 0,
        agreed_amount: typeof b.agreed_amount === "number" ? b.agreed_amount : null,
        currency: "USD" as Currency,
        deliverables_breakdown: breakdown,
        escrow,
        deal_currency:
          typeof b.currency === "string" && /^[A-Za-z]{3}$/.test(b.currency.trim())
            ? b.currency.trim().toUpperCase()
            : null,
        status: (STATUS_LABEL as Record<string, string>)[String(b.status)]
          ? (b.status as Booking["status"])
          : "pending",
        ad_terms: adTermsOf(b.ad_terms),
      };
    });
}

// Known once the brand workspace relays a funding method or a currency; it
// funds with money only (Paystack: card or M-Pesa).
export function railOf(
  rail: string | null | undefined,
  currency: string | null | undefined,
): Escrow["rail"] {
  return rail || currency ? "fiat" : null;
}

// Webhook state (escrow.funded / released / refunded) pushed by the brand app
// always wins over the relay snapshot, which can lag behind funding.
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
    const escrow: Escrow = {
      ...(b.escrow ?? {
        amount: null,
        creator_payout: null,
        total_deliverables: null,
        submitted_deliverables: null,
        approved_deliverables: null,
        funded_at: null,
        items: [],
      }),
      status,
      amount: s.amount ?? numOf(extra.amount) ?? b.agreed_amount ?? b.budget,
      creator_payout:
        s.payout_amount ??
        numOf(inCurrency(extra, "creator_payout", pushedCurrency) ?? extra.payout_amount),
      platform_fee: numOf(inCurrency(extra, "platform_fee", pushedCurrency)),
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
  const itemsRemaining = Math.max(0, itemsRequired - submitted);
  const phase = derivePhase({ escrow, itemsRequired, itemsRemaining, endDate: b.end_date });
  return {
    escrow,
    bd,
    itemsRequired,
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
    t === "reel" ? "Reel" : t === "video" ? "Video" : t === "post" ? "Post" : "Photo";
  const allowed = Array.from(new Set(remaining.map(toPost)));
  // The brand as SokoSauti names it (an older relay sends only brand_name, "Brand" when unnamed).
  const brand = publishFor.brand && typeof publishFor.brand === "object" ? publishFor.brand : null;
  const username =
    typeof brand?.username === "string" && /^[a-z0-9_]{3,30}$/.test(brand.username)
      ? brand.username
      : null;
  const collab: CollabContext = {
    bookingId: publishFor.id,
    campaignCode: `SS-${publishFor.id.slice(0, 8).toUpperCase()}`,
    // With `brand`, the relay's brand_name is only its fallback ("Brand" for a brand with no name).
    brandName: brand
      ? brand.business_name?.trim() ||
        (username ? `@${username}` : publishFor.brand_name || "Brand")
      : publishFor.brand_name || "Brand",
    brandUsername: username,
    brandUserId: brand?.user_id ?? null,
    brandLogoUrl: brand?.logo_url ?? publishFor.brand_logo_url ?? null,
    contentType: firstType,
    allowedTypes: allowed.length ? allowed : undefined,
  };
  return collab;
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
  post_rate: null,
  currency: "USD",
};
