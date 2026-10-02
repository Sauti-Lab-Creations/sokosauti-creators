// Shared escrow/on-chain UI primitives for the creator collab surface.
// All values come from the shared backend via marketplace-collab-relay — no mock data.
import { useEffect, useState } from "react";
import { AlertTriangle, ShieldCheck, Clock, Wallet, ExternalLink, Loader2, Upload } from "lucide-react";

export type EscrowStatus =
  | "awaiting_funding"
  | "funded"
  | "release_pending"
  | "released"
  | "refunded"
  | "awaiting_contract";

export type DeliverableItemStatus = "pending" | "approved" | "revision_requested" | "rejected";

export type DeliverableItem = {
  id: string;
  title: string | null;
  content_type: string | null;
  status: DeliverableItemStatus;
  feedback: string | null;
  media_url: string | null;
};

export type Escrow = {
  status: EscrowStatus;
  amount_pi: number | null;
  creator_payout_pi: number | null;
  platform_fee_pi?: number | null;
  total_deliverables: number | null;
  submitted_deliverables: number | null;
  approved_deliverables: number | null;
  network: "testnet" | "mainnet" | null;
  funded_at: string | null;
  released_at?: string | null;
  chain_fund_tx?: string | null;
  chain_settle_tx?: string | null;
  payout_txid?: string | null;
  creator_state?: string | null;
  can_upload?: boolean;
  items?: DeliverableItem[];
  /** Funding rail relayed by the brand workspace: Pi on-chain vs fiat (Paystack/M-Pesa). */
  rail?: "pi" | "fiat" | null;
  /** ISO currency code for fiat rails (USD, KES, …). */
  currency?: string | null;
};

/**
 * The single source of truth for what the creator sees. Everything here is
 * derived from state relayed by the brand workspace — never guessed locally.
 * `unknown` renders a neutral loading state, never "unfunded".
 */
export type Phase =
  | "unknown"
  | "awaiting_funding"
  | "ended_unfunded"
  | "ready"
  | "awaiting_review"
  | "action_needed"
  | "payment_processing"
  | "paid"
  | "refunded";

export function derivePhase(input: {
  escrow: Escrow | null | undefined;
  itemsRequired: number;
  itemsRemaining: number;
  endDate: string | null;
}): Phase {
  const { escrow, itemsRequired, itemsRemaining, endDate } = input;
  if (!escrow) return "unknown";

  const items = escrow.items ?? [];
  const submitted = escrow.submitted_deliverables ?? items.length;
  const approved =
    escrow.approved_deliverables ?? items.filter((i) => i.status === "approved").length;
  const canUpload = escrow.can_upload === true || escrow.status === "funded";
  const ended = !!endDate && new Date(endDate).getTime() < Date.now();

  if (escrow.status === "refunded") return "refunded";
  if (escrow.status === "released") return "paid";
  if (items.some((i) => i.status === "revision_requested" || i.status === "rejected")) {
    return "action_needed";
  }
  if (itemsRequired > 0 && approved >= itemsRequired) return "payment_processing";
  if (canUpload && itemsRemaining > 0) return "ready";
  if (submitted > 0 && itemsRemaining === 0) return "awaiting_review";
  if (escrow.status === "release_pending") return "payment_processing";
  if (canUpload) return "ready";
  if (escrow.status === "awaiting_funding" || escrow.status === "awaiting_contract") {
    return ended ? "ended_unfunded" : "awaiting_funding";
  }
  return "unknown";
}

export const PI_EXPLORER = "https://blockexplorer.minepi.com/testnet/transactions";

export function campaignCode(bookingId: string | null | undefined): string {
  return `SS-${String(bookingId ?? "").slice(0, 8).toUpperCase() || "UNKNOWN"}`;
}


const FIAT_SYMBOL: Record<string, string> = { USD: "$", KES: "KES ", NGN: "₦", GHS: "GH₵", ZAR: "R" };

/** Is this campaign funded on Pi, or with money (Paystack / M-Pesa)? */
export function isPiRail(escrow: Escrow | null | undefined): boolean {
  if (!escrow) return false;
  if (escrow.rail === "pi") return true;
  if (escrow.rail === "fiat") return false;
  // No rail relayed: only treat as Pi when there is on-chain evidence.
  return !!(escrow.network || escrow.chain_fund_tx || escrow.chain_settle_tx);
}

/** Formats a held/payout amount in the rail the brand actually funded with. */
export function fmtAmount(escrow: Escrow | null | undefined, n: number | null | undefined): string {
  if (n == null) return "—";
  if (isPiRail(escrow)) return `${n} π`;
  const code = (escrow?.currency ?? "USD").toUpperCase();
  const sym = FIAT_SYMBOL[code];
  const value = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return sym ? `${sym}${value}` : `${code} ${value}`;
}

export function PhaseBadge({ phase, escrow }: { phase: Phase; escrow: Escrow | null | undefined }) {
  const warn = "bg-[oklch(0.82_0.17_95)]/15 text-[oklch(0.85_0.17_95)]";
  const good = "bg-[oklch(0.7_0.18_150)]/20 text-[oklch(0.82_0.18_150)]";
  const map: Record<Phase, { text: string; cls: string } | null> = {
    unknown: { text: "Checking campaign status…", cls: "bg-muted text-muted-foreground" },
    awaiting_funding: { text: "Waiting for brand funding", cls: warn },
    ended_unfunded: { text: "Ended unfunded", cls: "bg-muted text-muted-foreground" },
    ready: { text: `Ready to deliver · ${fmtAmount(escrow, escrow?.amount_pi)} held`, cls: good },
    awaiting_review: { text: "Awaiting brand review", cls: "bg-primary/15 text-primary" },
    action_needed: { text: "Action needed · revision requested", cls: warn },
    payment_processing: { text: "Payment processing", cls: "bg-primary/15 text-primary" },
    paid: { text: `Payment processed · ${fmtAmount(escrow, escrow?.creator_payout_pi)}`, cls: good },
    refunded: { text: "Refunded to brand", cls: "bg-muted text-muted-foreground" },
  };
  const s = map[phase];
  if (!s) return null;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${s.cls}`}>
      {phase === "unknown" ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3" />}
      {s.text}
    </span>
  );
}

export function EscrowBadge({ escrow }: { escrow: Escrow | null | undefined }) {
  if (!escrow) return null;
  const phase = derivePhase({ escrow, itemsRequired: 0, itemsRemaining: 0, endDate: null });
  return <PhaseBadge phase={phase} escrow={escrow} />;
}

const ITEM_BADGE: Record<DeliverableItemStatus, { label: string; cls: string }> = {
  pending: { label: "Pending review", cls: "bg-primary/15 text-primary" },
  approved: { label: "Approved", cls: "bg-[oklch(0.7_0.18_150)]/20 text-[oklch(0.82_0.18_150)]" },
  revision_requested: { label: "Revision requested", cls: "bg-[oklch(0.82_0.17_95)]/15 text-[oklch(0.85_0.17_95)]" },
  rejected: { label: "Rejected", cls: "bg-destructive/15 text-destructive" },
};

export function DeliverableList({
  items,
  onReupload,
}: {
  items: DeliverableItem[];
  onReupload?: (item: DeliverableItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-3 space-y-2">
      {items.map((item) => {
        const needsWork = item.status === "revision_requested" || item.status === "rejected";
        const badge = ITEM_BADGE[item.status] ?? ITEM_BADGE.pending;
        return (
          <li
            key={item.id}
            className={`rounded-xl p-2.5 text-xs ${needsWork ? "bg-[oklch(0.82_0.17_95)]/12 ring-1 ring-[oklch(0.82_0.17_95)]/40" : "bg-surface-elevated"}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium text-foreground">
                {item.title || item.content_type || "Deliverable"}
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${badge.cls}`}>
                {badge.label}
              </span>
            </div>
            {needsWork && item.feedback && (
              <p className="mt-1.5 text-[11px] text-[oklch(0.85_0.17_95)]">“{item.feedback}”</p>
            )}
            {needsWork && onReupload && (
              <button
                onClick={() => onReupload(item)}
                className="mt-2 inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1.5 text-[11px] font-semibold text-primary-foreground"
              >
                <Upload className="h-3 w-3" />Re-upload this item
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function PayoutReceipt({ escrow }: { escrow: Escrow }) {
  return (
    <div className="mt-3 rounded-xl bg-surface-elevated p-3 text-[11px]">
      <p className="text-xs font-semibold text-foreground">Payment processed</p>
      <div className="mt-1.5 space-y-0.5 text-muted-foreground">
        <p>Your payout: <span className="font-semibold text-foreground">{fmtAmount(escrow, escrow.creator_payout_pi)}</span></p>
        <p>Platform fee: {fmtAmount(escrow, escrow.platform_fee_pi)}</p>
        {isPiRail(escrow) && escrow.network && <p>Network: {escrow.network}</p>}
      </div>
      <ChainTxLink label="Payout tx" hash={escrow.payout_txid ?? escrow.chain_settle_tx} />
    </div>
  );
}


export function WalletWarning() {
  return (
    <div className="mt-3 flex items-start gap-2 rounded-xl bg-[oklch(0.82_0.17_95)]/12 p-3 text-xs text-[oklch(0.85_0.17_95)]">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>Brands cannot fund your campaigns until you add your Pi wallet.</span>
    </div>
  );
}

function useCountdown(iso: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (Number.isNaN(ms)) return null;
  if (ms <= 0) return "Campaign ended";
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  return d > 0 ? `${d}d ${h}h left` : `${h}h left`;
}

export function PayoutPanel({
  escrow,
  endDate,
  itemsRemaining,
  linksRequired,
  itemsRequired,
}: {
  escrow: Escrow;
  endDate: string | null;
  itemsRemaining: number;
  linksRequired: number;
  itemsRequired: number;
}) {
  const countdown = useCountdown(endDate);
  return (
    <div className="mt-3 rounded-xl bg-surface-elevated p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-foreground">How you get paid</p>
        {countdown && (
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Clock className="h-3 w-3" />
            {countdown}
          </span>
        )}
      </div>
      <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted-foreground">
        <li>• All items submitted and the brand approves — instant release: 95% to your {isPiRail(escrow) ? "Pi wallet" : "payout account (bank or mobile money, paid by Paystack)"}, 5% platform fee.</li>
        <li>• All items submitted but the brand never approves — auto-release at the campaign end date.</li>
        <li>• Not all items submitted at the end date — 100% refund to the brand, you are paid nothing and no fee is taken.</li>
      </ul>
      <p className="mt-2 text-[11px] font-medium text-foreground">
        Payout unlocks when all {itemsRequired} items{linksRequired > 0 ? ` + ${linksRequired} post links` : ""} are submitted.
      </p>
      <p className="mt-1 text-[11px] font-semibold text-primary">Items remaining for payout: {itemsRemaining}</p>
      {isPiRail(escrow) && escrow.network === "testnet" && (
        <p className="mt-2 text-[10px] uppercase tracking-wide text-muted-foreground">Testnet — no real value</p>
      )}
    </div>
  );
}

export function ChainTxLink({ label, hash }: { label: string; hash: string | null | undefined }) {
  if (!hash) return null;
  return (
    <a
      href={`${PI_EXPLORER}/${hash}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-[10px] text-primary underline-offset-2 hover:underline"
    >
      {label} {hash.slice(0, 10)}… <ExternalLink className="h-3 w-3" />
    </a>
  );
}

export function WalletPill({ address }: { address: string | null }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-black/25 px-2 py-1 text-[10px] font-semibold">
      <Wallet className="h-3 w-3" />
      {address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "No Pi wallet"}
    </span>
  );
}
