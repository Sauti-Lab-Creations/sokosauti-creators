// What each collab card, Done row and detail sheet says: the copy deck as
// pure functions of a booking's stage and data. Components only lay it out.

import { campaignCode, type DeliverableItem } from "@/components/collab/escrow";
import type { PayoutAccount } from "@/lib/payout.functions";
import {
  accountLabel,
  daysSince,
  deliverablesLine,
  dueInfo,
  formatDay,
  formatMoney,
  formatRange,
  initials,
  sentAgo,
  typeName,
} from "./format";
import {
  body,
  dealOf,
  displayRail,
  eventOf,
  piNetwork,
  piPaidOf,
  shareOf,
  transferOf,
  type Amount,
} from "./money";
import { DELIVERABLE_TYPES, linkTargetsTotal, type Booking } from "./model";
import {
  STAGES,
  brandName,
  canAddLinks,
  collabTitle,
  type AcctState,
  type CollabItem,
  type CollabTab,
  type LinkProgress,
  type Stage,
  type Tone,
} from "./stage";

export type CollabAction =
  "accept" | "decline" | "upload" | "upload_changes" | "links" | "add_account" | "check_account";

export type LinksState =
  { status: "loading" } | { status: "error" } | { status: "ready"; progress: LinkProgress };

export type ViewCtx = {
  now: number;
  acct: AcctState;
  account: PayoutAccount | null;
  /** links.list for this booking, when it was asked for. */
  links?: LinksState | null;
};

export type CardView = {
  id: string;
  stage: Stage;
  tab: CollabTab;
  tone: Tone;
  /** "Safari Sips", or "A SokoSauti brand" when no source names the brand. */
  brandTitle: string;
  brandKnown: boolean;
  logoUrl: string | null;
  initials: string | null;
  title: string;
  amount: { text: string; label: string } | null;
  deliverables: string | null;
  /** The campaign dates, shown on invites. */
  dates: string | null;
  /** The campaign dates for any stage ("20 – 22 Oct"), for the Done rows. */
  period: string | null;
  rail: { step: number; paid: boolean } | null;
  status: string;
  pulse: boolean;
  spinner: boolean;
  details: string[];
  /** The brand's first change request, quoted. */
  quote: string | null;
  primary: CollabAction | null;
  secondary: CollabAction | null;
  /** The secondary action renders as a quiet text button. */
  secondaryQuiet: boolean;
  /** The short status a Done row shows. */
  doneStatus: string;
  /** The amount a Done row shows (paid only). */
  doneAmount: string | null;
};

const RAIL_STEPS = ["Accept", "Brand pays", "Deliver", "Brand approves", "Get paid"];

/** "Step 3 of 5: Deliver", or "Paid". */
export function railLabel(rail: { step: number; paid: boolean }): string {
  if (rail.paid) return "Paid";
  return `Step ${rail.step} of 5: ${RAIL_STEPS[rail.step - 1]}`;
}

function firstFeedback(items: DeliverableItem[] | undefined): string | null {
  const hit = (items ?? []).find(
    (i) => (i.status === "revision_requested" || i.status === "rejected") && i.feedback?.trim(),
  );
  return hit?.feedback?.trim() ?? null;
}

/** "Brand", "the brand", "The brand": a known name as is, otherwise the generic. */
function names(b: Booking, item: CollabItem) {
  const known = brandName(b, item.s);
  return {
    known: !!known,
    title: known ?? "A SokoSauti brand",
    mid: known ?? "the brand",
    start: known ?? "The brand",
  };
}

function money(a: Amount | null): string | null {
  return a ? formatMoney(a.amount, a.currency) : null;
}

/** The amount column for a card, per stage. Null shows no amount at all. */
function amountFor(item: CollabItem): { text: string; label: string } | null {
  const { b, s, stage } = item;
  const deal = money(dealOf(b));
  switch (stage) {
    case "invite":
      return deal ? { text: deal, label: "Offer" } : null;
    case "ready":
    case "changes":
    case "in_review":
    case "links_missing":
    case "approved_releasing": {
      const share = money(shareOf(b, s, stage));
      if (share) return { text: share, label: "Your share" };
      return deal ? { text: deal, label: "Deal value" } : null;
    }
    case "sending":
    case "delayed": {
      const t = money(transferOf(b));
      if (t) return { text: t, label: stage === "sending" ? "Sending" : "Payout" };
      return deal ? { text: deal, label: "Deal value" } : null;
    }
    case "paid": {
      const t = money(transferOf(b));
      return t ? { text: t, label: "Paid" } : null;
    }
    case "paid_pi": {
      const t = money(piPaidOf(b, s));
      return t ? { text: t, label: "Paid" } : null;
    }
    default:
      return deal ? { text: deal, label: "Deal value" } : null;
  }
}

function doneStatusFor(item: CollabItem, n: ReturnType<typeof names>): string {
  switch (item.stage) {
    case "paid":
      return "Paid";
    case "paid_pi":
      return "Paid in Pi";
    case "released":
      return "Payment released";
    case "declined":
      return "You declined";
    case "refunded":
      return "Refunded to brand";
    case "cancelled":
      return item.b.cancelled_by === "brand" ? `Cancelled by ${n.mid}` : "Cancelled";
    case "ended_unfunded":
      return "Ended · never paid in";
    case "invite_expired":
      return "Invite expired · not answered";
    case "completed_legacy":
      return "Completed";
    default:
      return "";
  }
}

/**
 * Whether the brand approved the work. A release can also be automatic (the
 * end date passed with no reply), so "approved" is said only when the data shows it.
 */
export function brandApproved(item: CollabItem): boolean {
  if (item.stage === "approved_releasing") return true;
  return eventOf(item.s) === "escrow.released" && body(item.s)?.auto === false;
}

const linkWord = (n: number) => (n === 1 ? "post link" : "post links");

export function cardView(item: CollabItem, ctx: ViewCtx): CardView {
  const { b, stage } = item;
  const info = STAGES[stage];
  const n = names(b, item);
  const due = dueInfo(b.end_date, ctx.now);
  const end = formatDay(b.end_date, ctx.now);
  const acctText =
    ctx.acct === "present" && ctx.account ? accountLabel(ctx.account) : "your payout account";
  const links = ctx.links?.status === "ready" ? ctx.links.progress : null;
  const targets = linkTargetsTotal(b);
  const linksAction: CollabAction | null = canAddLinks(b) ? "links" : null;
  const released = brandApproved(item) ? "Approved" : "Payment released";

  let status = "";
  let tone: Tone = info.tone;
  const details: string[] = [];
  let quote: string | null = null;
  let primary: CollabAction | null = null;
  let secondary: CollabAction | null = null;
  let secondaryQuiet = false;

  switch (stage) {
    case "returned":
      status = "Payout returned";
      details.push("It couldn't reach your account. Check that your payout details are right.");
      primary = "check_account";
      break;
    case "needs_account":
      status = `${released} · add M-Pesa or bank to get paid`;
      details.push("Your payout starts as soon as you add M-Pesa or bank.");
      primary = "add_account";
      break;
    case "needs_account_check":
      status = "Payout waiting for your account";
      details.push("We couldn't check your payout account.");
      primary = "check_account";
      break;
    case "changes":
      status = due && !due.overdue ? `Changes requested · ${due.text}` : "Changes requested";
      quote = firstFeedback(b.escrow?.items);
      if (!quote) details.push(`${n.start} asked for changes.`);
      primary = "upload_changes";
      secondary = linksAction;
      break;
    case "ready":
      if (due?.overdue) {
        status = "End date passed · upload now";
        tone = "warning";
        details.push(`If anything is missing when SokoSauti settles, ${n.mid} is refunded.`);
      } else {
        status = due ? `Ready to deliver · ${due.text}` : "Ready to deliver";
        if (end) details.push(`Upload everything by ${end}.`);
      }
      if (targets > 0) {
        details.push(
          links
            ? `Post links: ${links.submitted} of ${links.required} added`
            : `Post links: ${targets} needed`,
        );
      }
      primary = b.status === "completed" ? null : "upload";
      secondary = linksAction;
      if (!primary && secondary) {
        primary = secondary;
        secondary = null;
      }
      break;
    case "blocked_no_account":
      status = `Add M-Pesa or bank so ${n.mid} can pay you`;
      details.push(`${n.start} can't pay in until you add where you get paid.`);
      primary = "add_account";
      break;
    case "invite": {
      const ago = sentAgo(b.created_at, ctx.now);
      const days = daysSince(b.created_at, ctx.now);
      status = ago ? `New invite · Sent ${ago}` : "New invite";
      details.push(
        days != null && days >= 2
          ? `${n.start} has been waiting ${days} days for your reply.`
          : `${n.start} is waiting for your reply.`,
      );
      primary = "accept";
      secondary = "decline";
      break;
    }
    case "links_missing": {
      const missing = links ? links.remaining : targets;
      status = `${missing} ${linkWord(missing)} missing`;
      details.push(
        `Your uploads are in, but ${missing === 1 ? "this link" : "these links"} can no longer be added.${end ? ` SokoSauti may refund ${n.mid} after ${end}.` : ""}`,
      );
      break;
    }
    case "sending":
      status = "Sending your payout";
      details.push(
        b.payout?.status === "otp_required"
          ? "SokoSauti is confirming this transfer. Nothing for you to do."
          : `On its way to ${acctText}.`,
      );
      break;
    case "queued":
      status = `${released} · payout queued`;
      details.push(`Going to ${acctText}. It starts on its own.`);
      break;
    case "payout_preparing":
      status = `${released} · preparing your payout`;
      details.push("Updates here on its own.");
      break;
    case "payout_other":
      status = "Payout in progress";
      details.push("Updates here on its own.");
      break;
    case "approved_releasing":
      status = "Approved · releasing your payment";
      details.push(`${n.start} approved your work.`);
      break;
    case "delayed":
      status = "Payout delayed";
      details.push("The transfer didn't go through. SokoSauti retries it automatically.");
      secondary = "check_account";
      secondaryQuiet = true;
      break;
    case "in_review":
      status = `With ${n.mid} for review`;
      if (end) details.push(`If they don't reply, you're paid automatically after ${end}.`);
      break;
    case "awaiting_funding":
      status = `Waiting for ${n.mid} to pay`;
      details.push("Uploads open once the money is held.");
      break;
    case "checking":
      status = "Checking status…";
      break;
    case "invite_expired":
      // SokoSauti keeps an unanswered invite open; declining tells the brand.
      status = doneStatusFor(item, n);
      secondary = "decline";
      break;
    default:
      status = doneStatusFor(item, n);
  }

  const paid = stage === "paid" || stage === "paid_pi";
  const amount = amountFor(item);
  return {
    id: b.id,
    stage,
    tab: info.tab,
    tone,
    brandTitle: n.title,
    brandKnown: n.known,
    logoUrl:
      typeof b.brand_logo_url === "string" && /^https:\/\//.test(b.brand_logo_url)
        ? b.brand_logo_url
        : null,
    initials: n.known ? initials(n.title) : null,
    title: collabTitle(b, item.s),
    amount,
    deliverables: deliverablesLine(b.deliverables_breakdown, targets),
    dates: stage === "invite" ? formatRange(b.start_date, b.end_date, ctx.now) : null,
    period: formatRange(b.start_date, b.end_date, ctx.now),
    rail: info.step == null ? null : { step: Math.min(info.step, 5), paid: info.step === 6 },
    status,
    pulse: stage === "awaiting_funding",
    spinner: stage === "checking",
    details,
    quote,
    primary,
    secondary,
    secondaryQuiet,
    doneStatus: doneStatusFor(item, n),
    doneAmount: paid ? (amount?.text ?? null) : null,
  };
}

/**
 * The card with its "Add M-Pesa or bank" button turned into a quiet link, for
 * when another place on the screen already carries that one primary button.
 */
export function withQuietAccount(view: CardView): CardView {
  if (view.primary !== "add_account") return view;
  return { ...view, primary: null, secondary: "add_account", secondaryQuiet: true };
}

/** What a screen reader hears for a whole card: who, where it stands, the money and the dates. */
export function cardLabel(view: CardView): string {
  const parts = [view.brandTitle, view.status];
  if (view.amount) parts.push(`${view.amount.label} ${view.amount.text}`);
  const sub = [view.deliverables, view.dates].filter(Boolean).join(", ");
  if (sub) parts.push(sub);
  if (view.details[0]) parts.push(view.details[0].replace(/\.$/, ""));
  return `${parts.join(", ")}. Open details`;
}

export type DetailRow = { label: string; value: string; copy?: string; mono?: boolean };

export type DetailView = {
  card: CardView;
  campaignId: string;
  money: DetailRow[];
  dates: DetailRow[];
  brief: {
    text: string | null;
    whatToDeliver: string | null;
    notes: string | null;
    notesLabel: string;
  };
  deliver: DetailRow[];
  links:
    | { status: "none" }
    | { status: "loading" }
    | { status: "error" }
    | { status: "rows"; rows: DetailRow[] };
  uploads: DeliverableItem[];
  notes: string[];
  rail: "pi" | "fiat";
  brandMid: string;
  brandStart: string;
  piTx: string | null;
};

const PLATFORM_NAMES: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  story: "Story",
};
const platformName = (p: string) =>
  PLATFORM_NAMES[p] ?? (p ? p.charAt(0).toUpperCase() + p.slice(1) : "Post");

function payoutWord(status: string, acct: AcctState): string {
  switch (status) {
    case "paid":
      return "Paid";
    case "processing":
    case "otp_required":
      return "Sending";
    case "awaiting_payout_account":
      return acct === "present" ? "Queued" : "Waiting for your account";
    case "failed":
      return "Delayed";
    case "reversed":
      return "Returned";
    default:
      return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");
  }
}

/** Copy for a cancelled or refunded collab's reason; free text is the brand's own words. */
export function cancelReasonCopy(reason: string | null | undefined, brand: string): string | null {
  const r = reason?.trim();
  if (!r) return null;
  if (r === "campaign_ended_without_delivery") {
    return "The end date passed before everything was delivered, so the brand was refunded.";
  }
  if (/^[a-z_]+$/.test(r)) return "This collab was cancelled.";
  return `Reason from ${brand}: “${r}”`;
}

const HELD_STAGES: Stage[] = [
  "ready",
  "changes",
  "in_review",
  "links_missing",
  "approved_releasing",
];
const OFFER_STAGES: Stage[] = ["invite", "invite_expired", "declined"];

export function detailView(item: CollabItem, ctx: ViewCtx): DetailView {
  const card = cardView(item, ctx);
  const { b, s, stage } = item;
  const n = names(b, item);
  const isDone = card.tab === "done";

  const moneyRows: DetailRow[] = [];
  const deal = money(dealOf(b));
  moneyRows.push({
    label: OFFER_STAGES.includes(stage) ? "Offer" : "Deal value",
    value: deal ?? "Not set",
  });
  const share = money(shareOf(b, s, stage));
  if (share) moneyRows.push({ label: "Your share, after the 5% fee", value: share });
  const fundedAt = formatDay(b.escrow?.funded_at, ctx.now);
  if (fundedAt && HELD_STAGES.includes(stage)) {
    moneyRows.push({ label: "Held by SokoSauti since", value: fundedAt });
  }
  const releasedAt = formatDay(b.escrow?.released_at, ctx.now);
  if (releasedAt) {
    moneyRows.push({
      label: brandApproved(item) ? "Approved" : "Payment released",
      value: releasedAt,
    });
  }
  if (b.payout?.status) {
    const t = money(transferOf(b));
    moneyRows.push({
      label: "Payout",
      value: `${payoutWord(b.payout.status, ctx.acct)} · ${t ?? "Amount not on record"}`,
    });
    if (b.payout.receipt) {
      moneyRows.push({
        label: "Reference",
        value: b.payout.receipt,
        copy: b.payout.receipt,
        mono: true,
      });
    }
  } else if (stage === "paid_pi") {
    const pi = money(piPaidOf(b, s));
    moneyRows.push({ label: "Payout", value: `Paid · ${pi ?? "Amount not on record"}` });
  }

  const dates: DetailRow[] = [];
  const range = formatRange(b.start_date, b.end_date, ctx.now);
  if (range) dates.push({ label: "Campaign", value: range });
  if (!isDone) {
    const due = dueInfo(b.end_date, ctx.now);
    dates.push(
      due ? { label: "Time left", value: due.text } : { label: "End date", value: "No end date" },
    );
  }
  if (stage === "invite" || stage === "invite_expired") {
    const ago = sentAgo(b.created_at, ctx.now);
    if (ago) dates.push({ label: "Sent", value: ago.charAt(0).toUpperCase() + ago.slice(1) });
  }

  const deliver: DetailRow[] = [];
  const bd = b.deliverables_breakdown ?? {};
  for (const t of DELIVERABLE_TYPES) {
    const count = bd[t]?.count ?? 0;
    if (count <= 0) continue;
    const unit = formatMoney(bd[t]?.unit_rate, b.deal_currency);
    deliver.push({ label: typeName(t), value: unit ? `${count} · ${unit} each` : String(count) });
  }

  let links: DetailView["links"] = { status: "none" };
  if (b.link_targets.length > 0) {
    if (ctx.links?.status === "loading") links = { status: "loading" };
    else if (ctx.links?.status === "error") links = { status: "error" };
    else if (ctx.links?.status === "ready" && ctx.links.progress.platforms.length > 0) {
      links = {
        status: "rows",
        rows: ctx.links.progress.platforms.map((p) => ({
          label: `Post links · ${platformName(p.platform)}`,
          value: `${p.submitted} of ${p.required} added`,
        })),
      };
    } else {
      links = {
        status: "rows",
        rows: b.link_targets.map((t) => ({
          label: `Post links · ${platformName(t.platform)}`,
          value: `${t.required} needed`,
        })),
      };
    }
  }

  const notes: string[] = [];
  const network = piNetwork(b, s);
  switch (stage) {
    case "paid_pi":
      if (network === "testnet") notes.push("Pi testnet · no cash value");
      break;
    case "released":
      notes.push("No payout update has reached this app.");
      break;
    case "refunded":
    case "cancelled": {
      const reason = cancelReasonCopy(b.cancel_reason, n.mid);
      if (reason) notes.push(reason);
      break;
    }
    case "ended_unfunded": {
      const end = formatDay(b.end_date, ctx.now);
      notes.push(`${n.start} didn't fund this collab${end ? ` by ${end}` : ""}.`);
      break;
    }
    case "invite_expired":
      notes.push(
        `The campaign dates have passed. Decline it so ${n.mid} knows you won't take it on.`,
      );
      break;
  }

  const text = (v: string | null | undefined) =>
    typeof v === "string" && v.trim() ? v.trim() : null;
  return {
    card,
    campaignId: campaignCode(b.id),
    money: moneyRows,
    dates,
    brief: {
      // A one-line brief is already the sheet's subtitle.
      text: text(b.brief) === card.title ? null : text(b.brief),
      whatToDeliver: text(b.deliverables_description),
      notes: text(b.notes),
      notesLabel: `Notes from ${n.mid}`,
    },
    deliver,
    links,
    uploads: b.escrow?.items ?? [],
    notes,
    rail: displayRail(b, s),
    brandMid: n.mid,
    brandStart: n.start,
    piTx: stage === "paid_pi" ? (b.escrow?.payout_txid ?? b.escrow?.chain_settle_tx ?? null) : null,
  };
}

/** The five rules of getting paid, for the sheet and the detail disclosure. */
export function howPayoutsWork(brand: string, rail: "pi" | "fiat" = "fiat"): string[] {
  const where = rail === "pi" ? "your Pi wallet" : "your M-Pesa or bank";
  const Brand = brand.charAt(0).toUpperCase() + brand.slice(1);
  return [
    `${Brand} pays the full deal into escrow before you start. SokoSauti holds it.`,
    "Upload everything before the end date.",
    `When ${brand} approves, you get 95% to ${where}. SokoSauti keeps 5%.`,
    `If you delivered everything and ${brand} doesn't reply, you're paid automatically after the end date.`,
    `If anything is missing at the end date, ${brand} gets a full refund and you aren't paid.`,
  ];
}
