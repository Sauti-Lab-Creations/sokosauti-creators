import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useMemo, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Crown, Lock, Briefcase, Calendar, CheckCircle2, Clock, DollarSign, Upload, XCircle, Tag, Sparkles, X, Loader2, Pencil, Link2, Coins, Wallet, Smartphone } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";
import { myProfile } from "@/lib/posts.functions";
import {
  getRateCard,
  upsertRateCard,
  listBookings,
  updateBookingStatus,
  verifyPayoutNumber,
  getAvailability,
  setAvailability,
  PI_WALLET_RE,
  type Json,
} from "@/lib/collab.functions";
import { AVAILABILITY_OPTIONS, type AvailabilityStatus } from "@/components/AvailabilityBadge";

function AvailabilityControl() {
  const qc = useQueryClient();
  const getFn = useServerFn(getAvailability);
  const setFn = useServerFn(setAvailability);
  const { data } = useQuery({ queryKey: ["availability"], queryFn: () => getFn() });
  const current = data?.status ?? "available";
  const mut = useMutation({
    mutationFn: (status: AvailabilityStatus) => setFn({ data: { status } }),
    onMutate: async (status) => {
      await qc.cancelQueries({ queryKey: ["availability"] });
      const prev = qc.getQueryData(["availability"]);
      qc.setQueryData(["availability"], { status });
      return { prev };
    },
    onSuccess: (res) => {
      qc.setQueryData(["availability"], { status: res.status });
      qc.invalidateQueries({ queryKey: ["creator-preview"] });
      const label = AVAILABILITY_OPTIONS.find((o) => o.value === res.status)?.label;
      if (res.synced) toast.success(`Saved: ${label}`);
      else toast.success(`Saved: ${label}. SokoSauti will update shortly.`);
    },
    onError: (e: Error) => toast.error(e.message || "Couldn't save your availability"),
  });
  return (
    <section className="rounded-2xl bg-surface p-4">
      <p className="text-sm font-semibold">Availability</p>
      <p className="text-xs text-muted-foreground">Shown on your profile and on SokoSauti.</p>
      <div className="mt-3 grid gap-2" role="group" aria-label="Availability">
        {AVAILABILITY_OPTIONS.map((o) => {
          const active = (mut.isPending ? mut.variables : current) === o.value;
          return (
            <div
              key={o.value}
              className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm font-medium ${active ? "border-primary bg-primary/10" : "border-border"}`}
            >
              <span className={`h-2.5 w-2.5 rounded-full ${o.dot}`} aria-hidden />
              <span className="flex-1">{o.value === "busy" ? "Limited availability (busy)" : o.label}</span>
              {active && mut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              <Switch
                checked={active}
                disabled={mut.isPending}
                aria-label={o.label}
                onCheckedChange={(on) => {
                  // One option is always on: turning one on switches the others off.
                  if (on && o.value !== current) mut.mutate(o.value);
                }}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
import { CreatePostSheet, type CollabContext } from "@/components/CreatePostSheet";
import { LinksWorkspace } from "@/components/collab/LinksWorkspace";
import {
  PhaseBadge,
  PayoutPanel,
  PayoutReceipt,
  DeliverableList,
  WalletWarning,
  WalletPill,
  campaignCode,
  derivePhase,
  type Escrow,
  type DeliverableItem,
} from "@/components/collab/escrow";
import { useEscrowState, type EscrowStateRow } from "@/hooks/use-escrow-state";

export const Route = createFileRoute("/collaborations")({
  head: () => ({
    meta: [
      { title: "Collaborations · SokoSauti Creators Hub" },
      { name: "description", content: "Brand briefs, rates and deliverables for verified premium creators." },
      { property: "og:title", content: "Collaborations · SokoSauti Creators Hub" },
      { property: "og:description", content: "Brand briefs, rates and deliverables for verified creators." },
      { property: "og:url", content: "https://creators.sokosauti.com/collaborations" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/collaborations" }],
  }),
  component: CollabsPage,
});

type Currency = "USD";
type RateRow = {
  photo_rate: number | null;
  reel_rate: number | null;
  video_rate: number | null;
  story_rate: number | null;
  post_rate: number | null;
  currency: Currency;
  pi_wallet_address: string | null;
  pi_wallet_network: "testnet" | "mainnet";
  mpesa_number: string | null;
  mpesa_name: string | null;
};
type Payout = {
  status: string;
  receipt: string | null;
  amount: number | null;
  currency: string | null;
  reason: string | null;
};

type Breakdown = Partial<Record<"photo" | "reel" | "video" | "story" | "post", { count: number; unit_rate: number; submitted?: number }>>;
type Booking = {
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
};

const CURRENCY_SYMBOL: Record<Currency, string> = { USD: "$" };
const DELIVERABLE_TYPES = ["photo", "reel", "video", "story", "post"] as const;
type DType = (typeof DELIVERABLE_TYPES)[number];

function asRateRow(j: Json): RateRow | null {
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
    mpesa_number:
      typeof o.mpesa_pochi_number === "string"
        ? o.mpesa_pochi_number
        : typeof o.mpesa_number === "string"
          ? o.mpesa_number
          : null,
    mpesa_name:
      typeof o.mpesa_pochi_name === "string"
        ? o.mpesa_pochi_name
        : typeof o.mpesa_name === "string"
          ? o.mpesa_name
          : null,
  };
}

// The marketplace relay may return escrow data either as a nested `escrow`
// object or as flat `escrow_*` columns on the booking. Accept both, and infer
// "funded" from on-chain evidence when a status string is missing.
function normaliseEscrow(b: Record<string, Json>): Escrow | null {
  const nested = b.escrow;
  const hasNested = !!nested && typeof nested === "object" && !Array.isArray(nested);
  const src: Record<string, Json> = hasNested ? (nested as Record<string, Json>) : b;

  const str = (v: Json): string | null => (typeof v === "string" && v ? v : null);
  const num = (v: Json): number | null =>
    typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
  const bool = (v: Json): boolean => v === true;

  // `src.status` is the escrow status only inside a nested escrow object — on a
  // flat booking `status` is the BOOKING status and must never be read as escrow.
  const rawStatus = (hasNested ? str(src.status) : null) ?? str(src.escrow_status) ?? str(b.escrow_status);
  const fundedAt = str(src.funded_at) ?? str(b.escrow_funded_at) ?? str(b.funded_at);
  const fundTx = str(src.chain_fund_tx) ?? str(b.chain_fund_tx) ?? str(b.escrow_fund_tx);
  const settleTx = str(src.chain_settle_tx) ?? str(b.chain_settle_tx);
  const payoutTxid = str(src.payout_txid) ?? str(b.payout_txid) ?? str(b.txid);
  const releasedAt = str(src.released_at) ?? str(b.released_at);
  const fundedFlag = bool(src.escrow_funded) || bool(b.escrow_funded);
  const canUpload = bool(src.can_upload_deliverables) || bool(b.can_upload_deliverables);
  const creatorState = str(src.creator_state) ?? str(b.creator_state);

  const hasAny = rawStatus || fundedAt || fundTx || num(src.amount_pi) != null || num(b.escrow_amount_pi) != null || fundedFlag || canUpload || creatorState;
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
  if (!status) status = releasedAt || settleTx ? "released" : fundedAt || fundTx || fundedFlag ? "funded" : "awaiting_funding";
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
    return [{
      id: str(o.id) ?? `${index}`,
      title: str(o.title),
      content_type: str(o.content_type),
      status: itemStatus,
      feedback: str(o.feedback) ?? str(o.review_notes) ?? str(o.brand_feedback),
      media_url: str(o.media_url),
    }];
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
  const rail: Escrow["rail"] = rawRail === "pi"
    ? "pi"
    : rawRail
      ? "fiat"
      : currency && currency.toUpperCase() !== "PI"
        ? "fiat"
        : null;
  const amount = rail === "fiat"
    ? num(src.amount) ?? num(b.amount) ?? num(b.agreed_amount) ?? num(b.budget)
    : num(src.amount_pi) ?? num(b.escrow_amount_pi) ?? num(src.amount) ?? num(b.amount);

  return {
    status,
    rail,
    currency,
    amount_pi: amount,
    creator_payout_pi: rail === "fiat"
      ? num(src.creator_payout) ?? num(src.creator_payout_usd) ?? num(src.creator_payout_kes) ?? num(b.creator_payout)
      : num(src.creator_payout_pi) ?? num(b.creator_payout_pi),
    platform_fee_pi: rail === "fiat"
      ? num(src.platform_fee) ?? num(src.platform_fee_usd) ?? num(src.platform_fee_kes) ?? num(b.platform_fee)
      : num(src.platform_fee_pi) ?? num(b.platform_fee_pi),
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


function asBookings(j: Json): Booking[] {

  if (!j || typeof j !== "object" || Array.isArray(j)) return [];
  const list = (j as Record<string, Json>).bookings;
  if (!Array.isArray(list)) return [];
  return list
    .filter((b): b is Record<string, Json> => !!b && typeof b === "object" && !Array.isArray(b))
    .filter((b) => typeof b.id === "string")
    .map((b) => {
      const breakdownSource = b.deliverables_breakdown;
      const breakdown: Breakdown = {};
      if (breakdownSource && typeof breakdownSource === "object" && !Array.isArray(breakdownSource)) {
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
            return [{
              platform: typeof item.platform === "string" ? item.platform : "social",
              required: typeof item.required === "number" ? item.required : 0,
              submitted: typeof item.submitted === "number" ? item.submitted : 0,
            }];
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
        status: (STATUS_LABEL as Record<string, string>)[String(b.status)] ? (b.status as Booking["status"]) : "pending",
      };
    });
}

// Pi vs money, as relayed by the brand workspace. Anything that isn't Pi is fiat.
function railOf(rail: string | null | undefined, currency: string | null | undefined): Escrow["rail"] {
  const r = (rail ?? "").toLowerCase();
  if (r === "pi") return "pi";
  if (r) return "fiat";
  const c = (currency ?? "").toUpperCase();
  if (!c) return null;
  return c === "PI" ? "pi" : "fiat";
}

// Webhook state (escrow.funded / released / refunded) pushed by the brand app
// always wins over the relay snapshot, which can lag behind on-chain funding.
function mergeEscrowState(rows: Booking[], state: Map<string, EscrowStateRow>): Booking[] {
  if (state.size === 0) return rows;
  return rows.map((b) => {
    const s = state.get(b.id) ?? state.get(campaignCode(b.id));
    if (!s) return b;
    const pushed = (["funded", "released", "refunded"] as const).includes(
      s.escrow_status as "funded",
    )
      ? (s.escrow_status as Escrow["status"])
      : b.escrow?.status ?? "awaiting_funding";
    // An explicit upload unlock from the brand app always means funded.
    const status: Escrow["status"] = s.can_upload_deliverables ? "funded" : pushed;
    const extra = s.raw && typeof s.raw === "object" && !Array.isArray(s.raw)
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
    const pushedRail = railOf(s.rail ?? pushedFundingMethod, pushedCurrency) ?? b.escrow?.rail ?? null;
    const bookingAmount = b.agreed_amount ?? b.budget;
    const pushedAmount = pushedRail === "fiat"
      ? s.amount ?? numOf(extra.amount) ?? bookingAmount
      : numOf(extra.amount_pi ?? extra.amount) ?? s.amount ?? b.escrow?.amount_pi ?? null;
    const pushedPayout = pushedRail === "fiat"
      ? s.payout_amount ??
        numOf(extra.creator_payout ?? extra.creator_payout_usd ?? extra.creator_payout_kes ?? extra.payout_amount)
      : numOf(extra.creator_payout_pi) ?? s.payout_amount;
    const pushedFee = pushedRail === "fiat"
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
      creator_payout_pi: pushedPayout ?? (pushedRail === "fiat" ? null : b.escrow?.creator_payout_pi) ?? null,
      platform_fee_pi: pushedFee ?? (pushedRail === "fiat" ? null : b.escrow?.platform_fee_pi) ?? null,
      amount_pi: pushedAmount,
      payout_txid: typeof extra.txid === "string" ? extra.txid : b.escrow?.payout_txid ?? null,
      creator_state:
        typeof extra.creator_state === "string" ? extra.creator_state : b.escrow?.creator_state ?? null,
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
      : b.payout ?? null;
    return { ...b, escrow, payout };
  });
}


function summariseDeliverables(b: Breakdown | null): string {
  if (!b) return "—";
  const parts: string[] = [];
  for (const t of DELIVERABLE_TYPES) {
    const c = b[t]?.count ?? 0;
    if (c > 0) parts.push(`${c} ${t.charAt(0).toUpperCase()}${t.slice(1)}`);
  }
  return parts.join(" · ") || "—";
}

const STATUS_PILL: Record<Booking["status"], string> = {
  pending: "bg-primary/15 text-primary",
  accepted: "bg-[oklch(0.55_0.22_295)]/15 text-[oklch(0.78_0.18_295)]",
  in_progress: "bg-[oklch(0.82_0.17_95)]/15 text-[oklch(0.85_0.17_95)]",
  completed: "bg-[oklch(0.7_0.18_150)]/20 text-[oklch(0.82_0.18_150)]",
  declined: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};
const STATUS_LABEL: Record<Booking["status"], string> = {
  pending: "INVITED",
  accepted: "ACCEPTED",
  in_progress: "IN PROGRESS",
  completed: "COMPLETED",
  declined: "DECLINED",
  cancelled: "CANCELLED",
};

function maskMsisdn(n: string): string {
  return n.length > 6 ? `${n.slice(0, 6)}•••${n.slice(-3)}` : n;
}

function RateChip({ label, value, currency }: { label: string; value: number | null; currency: Currency }) {
  return (
    <div className="min-w-[78px] rounded-xl bg-black/15 px-3 py-2 text-center">
      <p className="text-[10px] uppercase opacity-80">{label}</p>
      <p className="text-base font-bold">{value == null ? "—" : `${CURRENCY_SYMBOL[currency]}${value}`}</p>
    </div>
  );
}

// M-Pesa / Pochi payout number. The name lookup (Hakikisha) runs on the brand
// app; payouts themselves are always initiated there, never from this app.
function PayoutNumberSection({
  number,
  name,
  onConfirm,
  onClear,
}: {
  number: string | null;
  name: string | null;
  onConfirm: (msisdn: string, name: string | null) => void;
  onClear: () => void;
}) {
  const [input, setInput] = useState(number ?? "");
  const [pending, setPending] = useState<{ msisdn: string; name: string | null; verified: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const verifyFn = useServerFn(verifyPayoutNumber);
  const verify = useMutation({
    mutationFn: async () => verifyFn({ data: { msisdn: input } }),
    onSuccess: (res) => {
      if (!res.ok) {
        setError(res.reason ?? "We could not check that number.");
        setPending(null);
        return;
      }
      setError(null);
      setPending({ msisdn: res.msisdn, name: res.name, verified: res.verified && !!res.name });
    },
    onError: (e: Error) => { setPending(null); setError(e.message); },
  });

  return (
    <div className="mt-4 rounded-2xl bg-surface p-3">
      <p className="flex items-center gap-1.5 text-sm font-semibold"><Smartphone className="h-4 w-4 text-primary" />M-Pesa payout number</p>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Your personal M-Pesa line or a Pochi la Biashara number. Only you and SokoSauti admins can see it.
      </p>
      {number && (
        <div className="mt-2 flex items-center justify-between rounded-xl bg-surface-elevated px-3 py-2 text-xs">
          <span>
            <span className="font-semibold text-foreground">{number}</span>
            {name && <span className="text-muted-foreground"> · {name}</span>}
          </span>
          <button type="button" onClick={() => { onClear(); setInput(""); setPending(null); }} className="text-[11px] font-semibold text-destructive">
            Remove
          </button>
        </div>
      )}
      <input
        value={input}
        onChange={(e) => { setInput(e.target.value); setPending(null); setError(null); }}
        placeholder="07XX XXX XXX"
        inputMode="tel"
        className="mt-2 w-full rounded-xl bg-surface-elevated px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
      />
      {error && <p className="mt-1 text-[11px] text-destructive">{error}</p>}
      {pending ? (
        <div className="mt-2 rounded-xl bg-surface-elevated p-3 text-xs">
          {pending.verified ? (
            <>
              <p className="text-muted-foreground">Registered as</p>
              <p className="font-semibold text-foreground">{pending.name}</p>
            </>
          ) : (
            <p className="text-muted-foreground">
              Safaricom didn’t return a name for this line right now. You can still save it — the name is
              confirmed again before any payout is sent.
            </p>
          )}
          <p className="mt-1 text-muted-foreground">{pending.msisdn}</p>
          <button
            type="button"
            onClick={() => { onConfirm(pending.msisdn, pending.name); setInput(pending.msisdn); setPending(null); toast.success("Number saved to your card — save to finish."); }}
            className="mt-2 w-full rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground"
          >
            {pending.verified ? "Yes, that's me — use this number" : "Use this number"}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => { if (input.trim()) verify.mutate(); }}
          disabled={verify.isPending || !input.trim()}
          className="mt-2 w-full rounded-full bg-surface-elevated py-2 text-xs font-semibold disabled:opacity-50"
        >
          {verify.isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Check this number"}
        </button>
      )}
    </div>
  );
}

function RateCardEditor({ initial, onClose, onSaved }: { initial: RateRow; onClose: () => void; onSaved: () => void }) {

  const [row, setRow] = useState<RateRow>(initial);
  const [walletError, setWalletError] = useState<string | null>(null);
  const fn = useServerFn(upsertRateCard);
  const m = useMutation({
    mutationFn: async () => fn({ data: row }),
    onSuccess: (res) => {
      const r = (res ?? {}) as Record<string, unknown>;
      const savedNumber = typeof r.saved_mpesa_number === "string" ? r.saved_mpesa_number : null;
      if (row.mpesa_number && r.payout_saved !== true) {
        toast.error("Your rates saved, but the M-Pesa number did not stick. Try again in a moment.");
        onSaved();
        return;
      }
      toast.success(
        savedNumber
          ? `Rates live · payout number saved (${maskMsisdn(savedNumber)})`
          : "Your rates are now live on SokoSauti.",
      );
      onSaved();
      onClose();
    },
    onError: (e: Error) => {
      const msg = e.message.includes("invalid_mpesa_number")
        ? "Use a Kenyan M-Pesa number, e.g. 0712345678"
        : e.message.includes("not_authorized")
          ? "You can only update your own payout details"
          : e.message;
      toast.error(msg);
    },
  });
  const fields: Array<[DType, string]> = [["photo", "Photo"], ["reel", "Reel"], ["video", "Video"], ["story", "Story"], ["post", "Post"]];
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[92dvh] w-full max-w-md flex-col rounded-t-3xl bg-background sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-center justify-between px-5 pt-5 pb-3">
          <h2 className="font-display text-lg font-bold">Edit your rate card</h2>
          <button onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-4">
        <p className="mb-4 text-xs text-muted-foreground">Leave a field blank if you don't offer that deliverable.</p>
        <div className="space-y-3">
          {fields.map(([key, label]) => (
            <div key={key} className="flex items-center gap-3">
              <label className="w-20 text-sm font-medium">{label}</label>
              <input
                type="number" min="0" inputMode="numeric"
                value={(row[`${key}_rate` as keyof RateRow] as number | null) ?? ""}
                onChange={(e) => setRow({ ...row, [`${key}_rate`]: e.target.value === "" ? null : Number(e.target.value) })}
                className="flex-1 rounded-xl bg-surface px-3 py-2 text-sm"
                placeholder="not offered"
              />
            </div>
          ))}
          <div className="flex items-center gap-3">
            <label className="w-20 text-sm font-medium">Currency</label>
            <div className="flex-1 rounded-xl bg-surface px-3 py-2 text-sm text-muted-foreground">USD — all rates are quoted in USD</div>
          </div>
        </div>

        <div className="mt-5 rounded-2xl bg-surface p-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><Wallet className="h-4 w-4 text-primary" />Pi wallet</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Brands fund campaigns into a Pi escrow contract and payouts settle to this address. Paste your public key (G…), never your secret key.</p>
          <input
            value={row.pi_wallet_address ?? ""}
            onChange={(e) => { setRow({ ...row, pi_wallet_address: e.target.value.trim() || null }); setWalletError(null); }}
            placeholder="G…"
            spellCheck={false}
            autoCapitalize="characters"
            className="mt-2 w-full rounded-xl bg-surface-elevated px-3 py-2 font-mono text-xs outline-none focus:ring-2 focus:ring-primary"
          />
          {walletError && <p className="mt-1 text-[11px] text-destructive">{walletError}</p>}
          <div className="mt-2 flex items-center gap-3">
            <label className="text-xs font-medium">Network</label>
            <select
              value={row.pi_wallet_network}
              onChange={(e) => setRow({ ...row, pi_wallet_network: e.target.value as "testnet" | "mainnet" })}
              className="flex-1 rounded-xl bg-surface-elevated px-3 py-2 text-xs"
            >
              <option value="testnet">Testnet</option>
              <option value="mainnet">Mainnet</option>
            </select>
          </div>
        </div>

        <PayoutNumberSection
          number={row.mpesa_number}
          name={row.mpesa_name}
          onConfirm={(msisdn, name) => setRow({ ...row, mpesa_number: msisdn, mpesa_name: name })}
          onClear={() => setRow({ ...row, mpesa_number: null, mpesa_name: null })}
        />
        </div>

        <div className="shrink-0 border-t border-border/60 px-5 pt-3" style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}>
          <button
            onClick={() => {
              const w = row.pi_wallet_address?.trim() ?? "";
              if (w) {
                if (w.startsWith("S")) { setWalletError("That is a secret key — paste your public key (G...)"); return; }
                if (!PI_WALLET_RE.test(w)) { setWalletError("Enter a valid Pi/Stellar public key (G… 56 characters)"); return; }
              }
              m.mutate();
            }}
            disabled={m.isPending} className="w-full rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {m.isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Save rates"}
          </button>
        </div>
      </div>
    </div>
  );
}


// Everything BookingCard needs to classify a booking into a lifecycle bucket,
// hoisted so the page can group + sort cards by the same live phase.
function bookingSignals(b: Booking) {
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
  return { escrow, bd, itemsRequired, linksRequired, linksSubmitted, items, submitted, itemsRemaining, phase };
}

type CollabTab = "invites" | "ongoing" | "processed";

// invites  — new collaboration invitations not yet accepted
// ongoing  — accepted work in flight: funded campaigns first (upload now),
//            waiting-for-funding below
// processed — completed / paid / refunded / declined / cancelled campaigns
function collabBucket(b: Booking): CollabTab {
  if (b.status === "pending") return "invites";
  if (b.status === "completed" || b.status === "declined" || b.status === "cancelled") return "processed";
  const { phase } = bookingSignals(b);
  if (phase === "paid" || phase === "refunded" || phase === "ended_unfunded") return "processed";
  return "ongoing";
}

// Funded & deliverable campaigns bubble to the top of "ongoing"; campaigns
// still waiting on the brand's budget sink to the bottom.
function ongoingRank(b: Booking): number {
  const { phase } = bookingSignals(b);
  if (phase === "action_needed") return 0;
  if (phase === "ready") return 1;
  if (phase === "awaiting_review" || phase === "payment_processing") return 2;
  if (phase === "awaiting_funding" || phase === "unknown") return 3;
  return 4;
}

function BookingCard({
  b,
  hasWallet,
  onPublish,
  onLinks,
}: {
  b: Booking;
  hasWallet: boolean;
  onPublish: (b: Booking) => void;
  onLinks: (b: Booking) => void;
}) {
  const qc = useQueryClient();
  const statusFn = useServerFn(updateBookingStatus);
  const m = useMutation({
    mutationFn: async (status: "accepted" | "declined") => statusFn({ data: { booking_id: b.id, status } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["collab", "bookings"] }); toast.success("Updated."); },
    onError: (e: Error) => toast.error(e.message),
  });
  const amount = b.agreed_amount ?? b.budget;
  const escrow = b.escrow ?? null;
  const bd = b.deliverables_breakdown ?? {};
  const itemsRequired = DELIVERABLE_TYPES.reduce((n, t) => n + (bd[t]?.count ?? 0), 0);
  const linksRequired = (b.link_requirements ?? []).reduce((n, l) => n + (l.required ?? 0), 0);
  const linksSubmitted = (b.link_requirements ?? []).reduce((n, l) => n + (l.submitted ?? 0), 0);
  const items = escrow?.items ?? [];
  // The relay's per-type `submitted` counters lag behind; take the strongest
  // evidence we have — relay counters, actual relayed items, or a settled escrow.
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
  const canUpload = phase === "ready" || phase === "action_needed";
  const storyRequired = (bd.story?.count ?? 0) > 0;
  // A campaign that is under review, processing or already paid can only have
  // reached that state with every required item delivered.
  const allDelivered = phase === "awaiting_review" || phase === "payment_processing" || phase === "paid";
  const submittedFor = (t: (typeof DELIVERABLE_TYPES)[number]) => {
    const required = bd[t]?.count ?? 0;
    if (allDelivered) return required;
    const fromItems = items.filter((i) => (i.content_type ?? "").toLowerCase() === t).length;
    let n = Math.max(bd[t]?.submitted ?? 0, fromItems);
    if (n === 0 && submitted > 0 && itemsRequired > 0) {
      n = Math.min(required, Math.round((submitted * required) / itemsRequired));
    }
    return Math.min(n, required);
  };


  return (
    <article className="rounded-2xl bg-surface p-4 shadow-card">
      <div className="flex items-start gap-3">
        {b.brand_logo_url
          ? <img src={b.brand_logo_url} alt={b.brand_name ?? "Brand"} className="h-12 w-12 shrink-0 rounded-xl object-cover" />
          : <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary"><Briefcase className="h-5 w-5" /></div>}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-foreground">{b.brand_name ?? "Brand"}</p>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_PILL[b.status]}`}>{STATUS_LABEL[b.status]}</span>
          </div>
          <h3 className="mt-0.5 line-clamp-1 text-base font-semibold text-foreground">{(b.brief ?? "").split("\n")[0] || "Brand brief"}</h3>
          {b.deliverables_description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{b.deliverables_description}</p>}
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><DollarSign className="h-3.5 w-3.5 text-primary" />{CURRENCY_SYMBOL[b.currency] ?? "$"}{amount}</span>
            {b.start_date && <span className="flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />{new Date(b.start_date).toLocaleDateString()}</span>}
            <span className="flex items-center gap-1"><Tag className="h-3.5 w-3.5" />{summariseDeliverables(b.deliverables_breakdown)}</span>
          </div>
          <p className="mt-2 font-mono text-[10px] text-muted-foreground">{campaignCode(b.id)}</p>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <PhaseBadge phase={phase} escrow={escrow} />
            {b.payout && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                  b.payout.status === "paid"
                    ? "bg-[oklch(0.7_0.18_150)]/20 text-[oklch(0.82_0.18_150)]"
                    : b.payout.status === "failed"
                      ? "bg-destructive/15 text-destructive"
                      : "bg-primary/15 text-primary"
                }`}
                title={b.payout.reason ?? undefined}
              >
                <Smartphone className="h-3 w-3" />
                {b.payout.status === "paid"
                  ? `Paid out${b.payout.receipt ? ` · ${b.payout.receipt}` : ""}`
                  : b.payout.status === "failed"
                    ? "Payout failed"
                    : `Payout ${b.payout.status}`}
              </span>
            )}
          </div>

          {!hasWallet && <WalletWarning />}

          {itemsRequired > 0 && (
            <div className="mt-2 space-y-0.5">
              {DELIVERABLE_TYPES.filter((t) => (bd[t]?.count ?? 0) > 0).map((t) => (
                <p key={t} className="text-[11px] text-muted-foreground">
                  {submittedFor(t)} of {bd[t]?.count ?? 0} {t}s submitted
                </p>
              ))}
            </div>
          )}

          {storyRequired && (
            <p className="mt-1 text-[11px] font-medium text-primary">
              Story deliverables also need the live post link submitted under “Post links”.
            </p>
          )}

          <DeliverableList items={items} onReupload={() => onPublish(b)} />

          {phase === "paid" && escrow && <PayoutReceipt escrow={escrow} />}

          {escrow && (phase === "ready" || phase === "awaiting_review" || phase === "action_needed") && (
            <PayoutPanel
              escrow={escrow}
              endDate={b.end_date}
              itemsRemaining={itemsRemaining}
              linksRequired={linksRequired}
              itemsRequired={itemsRequired}
            />
          )}

          <div className="mt-3 flex gap-2">
            {b.status === "pending" && (
              <>
                <button onClick={() => m.mutate("accepted")} disabled={m.isPending} className="flex-1 rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">
                  <span className="inline-flex items-center justify-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Accept</span>
                </button>
                <button onClick={() => m.mutate("declined")} disabled={m.isPending} className="flex-1 rounded-full bg-surface-elevated py-2 text-xs font-semibold text-foreground disabled:opacity-50">
                  <span className="inline-flex items-center justify-center gap-1"><XCircle className="h-3.5 w-3.5" />Decline</span>
                </button>
              </>
            )}
            {b.status !== "pending" && b.status !== "declined" && b.status !== "cancelled" && (
              <>
                {phase === "unknown" && (
                  <span className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-center text-xs font-medium text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    Checking campaign status…
                  </span>
                )}
                {phase === "awaiting_funding" && (
                  <span className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-center text-xs font-medium text-muted-foreground">
                    <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[oklch(0.82_0.17_95)]" />
                    <Clock className="h-3.5 w-3.5 shrink-0" />
                    Waiting for the campaign budget to be funded
                  </span>
                )}
                {phase === "ended_unfunded" && (
                  <span className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-center text-xs font-medium text-muted-foreground">
                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                    Ended without funding — no payment was locked; no deliverables required.
                  </span>
                )}
                {phase === "refunded" && (
                  <span className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-center text-xs font-medium text-muted-foreground">
                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                    Refunded to the brand — uploads are closed.
                  </span>
                )}
                {phase === "awaiting_review" && (
                  <span className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-center text-xs font-medium text-muted-foreground">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    All items uploaded — awaiting brand review
                  </span>
                )}
                {phase === "payment_processing" && (
                  <span className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-center text-xs font-medium text-primary">
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    Payment processing — payout in flight
                  </span>
                )}
                {phase === "paid" && (
                  <span className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-surface-elevated px-3 py-2 text-center text-xs font-medium text-muted-foreground">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    Payment processed
                  </span>
                )}
                {canUpload && (
                  <>
                    <button
                      onClick={() => onPublish(b)}
                      className="flex-1 rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground"
                    >
                      <span className="inline-flex items-center justify-center gap-1">
                        <Upload className="h-3.5 w-3.5" />
                        {phase === "action_needed" ? "Upload revision" : "Deliver now"}
                      </span>
                    </button>

                    {(linksRequired > 0 || storyRequired) && (
                      <button
                        onClick={() => onLinks(b)}
                        className="flex-1 rounded-full bg-surface-elevated py-2 text-xs font-semibold text-foreground"
                      >
                        <span className="inline-flex items-center justify-center gap-1"><Link2 className="h-3.5 w-3.5" />Post links</span>
                      </button>
                    )}
                  </>
                )}
              </>
            )}
            {b.status === "declined" && (
              <span className="flex flex-1 items-center justify-center gap-1 rounded-full bg-surface-elevated py-2 text-xs font-medium text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />Declined
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

function CollabsPage() {
  const { user, loading } = useSession();
  const profileFn = useServerFn(myProfile);
  const rateFn = useServerFn(getRateCard);
  const bookingsFn = useServerFn(listBookings);
  const [editOpen, setEditOpen] = useState(false);
  const [publishFor, setPublishFor] = useState<Booking | null>(null);
  const [linksFor, setLinksFor] = useState<Booking | null>(null);
  const [tab, setTab] = useState<CollabTab | null>(null);

  const { data: prof } = useQuery({ queryKey: ["my-profile", user?.id], queryFn: () => profileFn(), enabled: !!user });
  const isPremium = !!(prof?.profile as { is_premium?: boolean } | undefined)?.is_premium;

  const { data: rateJson, refetch: refetchRate } = useQuery({
    queryKey: ["collab", "rates", user?.id],
    queryFn: () => rateFn(),
    enabled: !!user && isPremium,
  });
  const rate: RateRow = asRateRow(rateJson as Json) ?? { photo_rate: null, reel_rate: null, video_rate: null, story_rate: null, post_rate: null, currency: "USD", pi_wallet_address: null, pi_wallet_network: "testnet", mpesa_number: null, mpesa_name: null };

  const { data: bookingsJson, error: bookingsError } = useQuery({
    queryKey: ["collab", "bookings", user?.id],
    queryFn: () => bookingsFn(),
    enabled: !!user && isPremium,
    retry: 1,
    // Escrow funding happens on-chain in the brand workspace, so there is no
    // postgres channel to subscribe to — poll fast while any live campaign is
    // still waiting for its budget, and slow down once everything is funded.
    refetchInterval: (query) => {
      const rows = asBookings(query.state.data as Json);
      const waiting = rows.some(
        (b) =>
          (b.status === "accepted" || b.status === "in_progress") &&
          !b.escrow?.can_upload &&
          b.escrow?.status !== "released" &&
          b.escrow?.status !== "refunded",
      );
      return waiting ? 8_000 : 60_000;
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 0,
  });
  // Webhook-pushed funding state from the brand app is the freshest signal;
  // it overrides whatever the relay snapshot said.
  const escrowState = useEscrowState(!!user && isPremium);
  const bookings = mergeEscrowState(asBookings(bookingsJson as Json), escrowState);

  // Announce the moment a campaign becomes funded so the creator knows uploads opened.
  const fundedSeen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const funded = new Set(bookings.filter((b) => b.escrow?.status === "funded").map((b) => b.id));
    if (fundedSeen.current === null) {
      fundedSeen.current = funded;
      return;
    }
    for (const id of funded) {
      if (!fundedSeen.current.has(id)) {
        toast.success("Campaign budget funded — you can upload deliverables now.");
        break;
      }
    }
    fundedSeen.current = funded;
  }, [bookings]);



  if (loading) return <AppShell title="Collaborations"><div className="pt-10 text-center text-sm text-muted-foreground">Loading…</div></AppShell>;

  if (!user) {
    return (
      <AppShell title="Collaborations">
        <div className="space-y-5 pt-8 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground shadow-glow">
            <Lock className="h-7 w-7" />
          </span>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">Sign in for Collabs</h1>
            <p className="mt-2 px-6 text-sm text-muted-foreground">Collaborations between brands and creators are available to signed-up creators only.</p>
          </div>
          <Link to="/auth" className="inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground">Sign in / Sign up</Link>
        </div>
      </AppShell>
    );
  }

  if (!isPremium) {
    return (
      <AppShell title="Collaborations">
        <div className="space-y-5 pt-6">
          <section className="relative overflow-hidden rounded-3xl bg-gradient-primary p-6 text-primary-foreground shadow-glow">
            <Crown className="h-10 w-10" />
            <h1 className="mt-3 font-display text-2xl font-bold leading-tight">Premium unlocks brand Collabs</h1>
            <p className="mt-2 text-sm opacity-90">Upgrade to Premium to publish your rate card and receive brand bookings directly here.</p>
            <Link to="/settings" className="mt-4 inline-flex items-center gap-1 rounded-full bg-black/25 px-4 py-2 text-sm font-semibold">
              <Sparkles className="h-4 w-4" />Go Premium in Settings
            </Link>
          </section>
          <div className="rounded-2xl bg-surface p-4 text-sm">
            <p className="font-semibold">What you get</p>
            <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
              <li>• Listed on the SokoSauti Marketplace where brands discover creators</li>
              <li>• Brand briefs land directly in your Collabs inbox</li>
              <li>• Set your own rates · accept / decline · upload deliverables</li>
              <li>• Transparent, automated payouts when deliverables are approved</li>
            </ul>
          </div>
        </div>
      </AppShell>
    );
  }

  const buckets: Record<CollabTab, Booking[]> = { invites: [], ongoing: [], processed: [] };
  for (const b of bookings) buckets[collabBucket(b)].push(b);
  buckets.ongoing.sort((a, b) => ongoingRank(a) - ongoingRank(b));

  const TABS: Array<{ key: CollabTab; label: string; hint: string; empty: string }> = [
    { key: "invites", label: "New invites", hint: "New collaboration invitations waiting on your response.", empty: "No new invitations right now. New brand briefs will land here." },
    { key: "ongoing", label: "Ongoing", hint: "Accepted campaigns. Funded ones are on top — upload deliverables there first.", empty: "Nothing in progress. Accept an invite to get started." },
    { key: "processed", label: "Processed", hint: "Completed, paid, refunded or closed campaigns.", empty: "No completed or processed campaigns yet." },
  ];
  const activeTab: CollabTab =
    tab !== null && bookings.some((b) => collabBucket(b) === tab)
      ? tab
      : buckets.invites.length > 0
        ? "invites"
        : buckets.ongoing.length > 0
          ? "ongoing"
          : "processed";
  const shown = buckets[activeTab];

  return (
    <AppShell title="Collaborations">
      <div className="space-y-5 pt-1">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Your Collabs</h1>
          <p className="text-sm text-muted-foreground">Briefs come in from brands on the SokoSauti marketplace. Accept, deliver, get paid.</p>
        </div>

        <section className="rounded-2xl bg-gradient-primary p-4 text-primary-foreground shadow-glow">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider opacity-80">Your rates</p>
              <p className="font-display text-xl font-bold">Bookable on SokoSauti</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-black/25 px-2 py-1 text-[10px] font-bold">USD</span>
              <WalletPill address={rate.pi_wallet_address} />
              <Briefcase className="h-7 w-7 opacity-90" />
            </div>
          </div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            <RateChip label="Photo" value={rate.photo_rate} currency={rate.currency} />
            <RateChip label="Reel" value={rate.reel_rate} currency={rate.currency} />
            <RateChip label="Video" value={rate.video_rate} currency={rate.currency} />
            <RateChip label="Story" value={rate.story_rate} currency={rate.currency} />
            <RateChip label="Post" value={rate.post_rate} currency={rate.currency} />
          </div>
          {(() => {
            const hasRates = [rate.photo_rate, rate.reel_rate, rate.video_rate, rate.story_rate, rate.post_rate].some((v) => v != null && v > 0);
            return (
              <button onClick={() => setEditOpen(true)} className="mt-3 inline-flex w-full items-center justify-center gap-1 rounded-full bg-black/25 py-2 text-xs font-semibold">
                <Pencil className="h-3.5 w-3.5" />{hasRates ? "Update rate card" : "Set your rate card"}
              </button>
            );
          })()}
        </section>

        <AvailabilityControl />

        {bookingsError ? (
          <div className="rounded-2xl bg-surface p-6 text-center text-sm text-muted-foreground">
            We couldn't load your bookings right now. Pull down to refresh or try again shortly.
          </div>
        ) : bookings.length === 0 ? (
          <div className="rounded-2xl bg-surface p-6 text-center text-sm text-muted-foreground">
            No bookings yet. Brands will reach you once your rates are live.
          </div>

        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1 rounded-2xl bg-surface p-1" role="tablist" aria-label="Collaboration stage">
              {TABS.map((t) => {
                const count = buckets[t.key].length;
                const active = t.key === activeTab;
                return (
                  <button
                    key={t.key}
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(t.key)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {t.label}
                    {count > 0 && (
                      <span className={`rounded-full px-1.5 text-[10px] font-bold ${active ? "bg-black/25" : "bg-surface-elevated"}`}>
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">{TABS.find((t) => t.key === activeTab)?.hint}</p>
            {shown.length === 0 ? (
              <div className="rounded-2xl bg-surface p-6 text-center text-sm text-muted-foreground">
                {TABS.find((t) => t.key === activeTab)?.empty}
              </div>
            ) : (
              shown.map((b) => (
                <BookingCard key={b.id} b={b} hasWallet={!!rate.pi_wallet_address} onPublish={setPublishFor} onLinks={setLinksFor} />
              ))
            )}
          </div>
        )}

        <Link to="/earnings" className="flex items-center justify-center gap-1.5 rounded-2xl bg-surface py-3 text-sm font-semibold text-foreground">
          <Coins className="h-4 w-4 text-primary" />View earnings & on-chain settlement
        </Link>
        <p className="pt-2 text-center text-xs text-muted-foreground">Approved deliverables flow back to the brand on SokoSauti — payouts auto-release on completion.</p>
      </div>

      {linksFor && <LinksWorkspace bookingId={linksFor.id} onClose={() => setLinksFor(null)} />}
      {editOpen && <RateCardEditor initial={rate} onClose={() => setEditOpen(false)} onSaved={() => refetchRate()} />}
      {publishFor && (() => {
        const remaining = (Object.keys(publishFor.deliverables_breakdown ?? {}) as DType[])
          .filter((t) => (publishFor.deliverables_breakdown?.[t]?.count ?? 0) > 0);
        const firstType: DType = (remaining[0] ?? "photo");
        const toPost = (t: DType): "Video" | "Reel" | "Photo" | "Post" =>
          t === "reel" ? "Reel" : t === "video" || t === "story" ? "Video" : t === "post" ? "Post" : "Photo";
        const allowed = Array.from(new Set(remaining.map(toPost)));
        const collab: CollabContext = {
          bookingId: publishFor.id,
          campaignCode: `SS-${publishFor.id.slice(0, 8).toUpperCase()}`,
          brandName: publishFor.brand_name ?? "Brand",
          contentType: firstType,
          allowedTypes: allowed.length ? allowed : undefined,
        };
        return <CreatePostSheet open onClose={() => setPublishFor(null)} collab={collab} />;
      })()}
    </AppShell>
  );
}
