import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Building2, ChevronRight, Coins, Info, Smartphone, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PayoutAccount } from "@/lib/payout.functions";
import { accountLabel, formatMoney, moneyParts, plural } from "@/lib/collab/format";
import type { CurrencyLine, MoneySummary } from "@/lib/collab/money";
import type { CollabTab } from "@/lib/collab/stage";
import { BTN_PRIMARY, BTN_QUIET, EYEBROW, FOCUS, PRESS, SKELETON } from "./ui";

export type AccountView =
  | { status: "loading" }
  | { status: "error" }
  | { status: "absent" }
  | { status: "present"; account: PayoutAccount };

const MAX_LINES = 2;

/** The card holds an amount, a payout account alert, or only where payouts go. */
export function moneyMode(summary: MoneySummary): "amounts" | "compact" {
  const { paid, held, onTheWay } = summary;
  const hasPaid = paid.lines.length > 0 || paid.unknown > 0;
  return hasPaid || held.count + onTheWay.count > 0 ? "amounts" : "compact";
}

/** The account alert shows when an approved payout waits for an account that doesn't exist. */
export function showsAccountAlert(summary: MoneySummary, account: AccountView): boolean {
  return account.status === "absent" && summary.blocked.needsAccount.length > 0;
}

function HeroLine({ line }: { line: CurrencyLine }) {
  const parts = moneyParts(line.sum, line.currency);
  if (!parts) return null;
  return (
    <p className="font-display text-[clamp(32px,11vw,40px)] font-bold leading-none tracking-tight tabular-nums">
      <span className="sr-only">{formatMoney(line.sum, line.currency)}</span>
      <span
        aria-hidden
        className={cn(
          "align-[0.18em] text-[20px] font-semibold text-foreground/70",
          parts.symbol.length > 1 ? "mr-1.5" : "mr-0.5",
        )}
      >
        {parts.symbol}
      </span>
      <span aria-hidden>{parts.number}</span>
    </p>
  );
}

function MoreLines({
  lines,
  render,
}: {
  lines: CurrencyLine[];
  render: (line: CurrencyLine) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const shown = open ? lines : lines.slice(0, MAX_LINES);
  const rest = lines.length - MAX_LINES;
  return (
    <>
      {shown.map((l) => (
        <div key={l.currency}>{render(l)}</div>
      ))}
      {!open && rest > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn("min-h-11 text-[13px] font-semibold text-primary", FOCUS)}
        >
          + {plural(rest, "more currency", "more currencies")}
        </button>
      )}
    </>
  );
}

function Tile({
  label,
  lines,
  value,
  sub,
  onClick,
}: {
  label: string;
  lines: CurrencyLine[] | null;
  value: string;
  sub: string | null;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-1 whitespace-nowrap text-[13px] leading-[18px] text-muted-foreground">
        {label}
        {onClick && <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />}
      </span>
      <span className="mt-1.5 block min-w-0">
        {lines && lines.length > 0 ? (
          lines.slice(0, MAX_LINES).map((l) => {
            const parts = moneyParts(l.sum, l.currency);
            return (
              <span
                key={l.currency}
                className="block font-display text-[clamp(16px,4.6vw,20px)] font-bold leading-[26px] tabular-nums"
              >
                <span className="sr-only">{formatMoney(l.sum, l.currency)}</span>
                {/* A word symbol ("KSh") may wrap above a long number; the number never breaks. */}
                <span aria-hidden className="text-[13px] font-semibold text-muted-foreground">
                  {parts?.symbol}
                </span>
                {(parts?.symbol.length ?? 0) > 1 ? " " : <span className="mr-px" />}
                <span aria-hidden className="whitespace-nowrap">
                  {parts?.number}
                </span>
              </span>
            );
          })
        ) : (
          <span
            className={cn(
              "block leading-[26px]",
              value === "None right now"
                ? "text-[15px] font-semibold text-muted-foreground"
                : "font-display text-[clamp(16px,4.6vw,20px)] font-bold tabular-nums",
            )}
          >
            {value}
          </span>
        )}
        {lines && lines.length > MAX_LINES && (
          <span className="block text-[13px] text-muted-foreground">
            + {plural(lines.length - MAX_LINES, "more currency", "more currencies")}
          </span>
        )}
      </span>
      {sub && (
        <span className="mt-0.5 block text-[13px] leading-[18px] text-muted-foreground">{sub}</span>
      )}
    </>
  );
  const cls =
    "flex min-h-[88px] min-w-0 flex-col rounded-2xl bg-black/20 p-3 text-left ring-1 ring-inset ring-white/[0.06]";
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, PRESS, FOCUS)}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function AccountAlert({
  count,
  brand,
  onManage,
  className,
}: {
  count: number;
  brand: string | null;
  onManage: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn("rounded-2xl bg-warning/10 p-4 ring-1 ring-inset ring-warning/30", className)}
    >
      <p className="flex items-center gap-2 text-[15px] font-semibold leading-5">
        <TriangleAlert className="h-4 w-4 shrink-0 text-warning" aria-hidden />
        Add M-Pesa or bank to get paid
      </p>
      <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">
        {count === 1
          ? `Your ${brand ? `${brand} ` : ""}payout is waiting.`
          : `${count} payouts are waiting.`}
      </p>
      <button type="button" onClick={onManage} className={cn(BTN_PRIMARY, "mt-3")}>
        Add M-Pesa or bank
      </button>
    </div>
  );
}

function AccountRow({
  account,
  summary,
  onManage,
  onRetry,
}: {
  account: AccountView;
  summary: MoneySummary;
  onManage: () => void;
  onRetry: () => void;
}) {
  const row = `flex min-h-14 w-full items-center gap-3 rounded-2xl text-left ${FOCUS}`;
  if (account.status === "loading") {
    return (
      <div className="flex min-h-14 items-center gap-3" aria-hidden>
        <span className={cn(SKELETON, "h-10 w-10 rounded-full")} />
        <span className="flex-1 space-y-2">
          <span className={cn(SKELETON, "block h-3.5 w-40")} />
          <span className={cn(SKELETON, "block h-3 w-24")} />
        </span>
      </div>
    );
  }
  if (account.status === "error") {
    return (
      <div className="flex min-h-14 items-center justify-between gap-3">
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          We couldn't check your payout account.
        </p>
        <button type="button" onClick={onRetry} className={cn(BTN_QUIET, "-mr-3 shrink-0")}>
          Try again
        </button>
      </div>
    );
  }
  if (account.status === "absent") {
    return (
      <button type="button" onClick={onManage} className={row}>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
          <Smartphone className="h-[18px] w-[18px]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-5">Add where you get paid</span>
          <span className="block text-[13px] leading-[18px] text-muted-foreground">
            M-Pesa or bank
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
    );
  }
  const a = account.account;
  const Icon = a.type === "mobile_money" ? Smartphone : Building2;
  const returned = summary.blocked.returned > 0;
  const rawStatus = a.status && a.status !== "verified" && a.status !== "active" ? a.status : null;
  return (
    <button type="button" onClick={onManage} className={row}>
      <span
        className={cn(
          "grid h-10 w-10 shrink-0 place-items-center rounded-full",
          returned ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary",
        )}
      >
        <Icon className="h-[18px] w-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-[18px] text-muted-foreground">
          {returned ? "Payout returned · check your details" : "Payouts go to"}
        </span>
        <span className="block truncate text-[15px] font-semibold leading-5">
          {accountLabel(a)}
        </span>
      </span>
      {rawStatus && (
        <span className="shrink-0 rounded-full bg-warning/15 px-2 py-0.5 text-[13px] font-bold text-warning">
          {rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1)}
        </span>
      )}
      <span className="flex shrink-0 items-center text-[15px] font-semibold text-primary">
        Manage
        <ChevronRight className="h-4 w-4" aria-hidden />
      </span>
    </button>
  );
}

function PiRow({ summary }: { summary: MoneySummary }) {
  const parts = [
    summary.piPaid > 0 ? `${summary.piPaid} paid in Pi` : null,
    summary.piHeld > 0 ? `${summary.piHeld} held in Pi` : null,
  ].filter(Boolean);
  return (
    <Link to="/earnings" className={cn("flex min-h-14 items-center gap-3 rounded-2xl", FOCUS)}>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-elevated text-foreground/80">
        <Coins className="h-[18px] w-[18px]" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-5">Pi collabs</span>
        <span className="block text-[13px] leading-[18px] text-muted-foreground">
          {parts.length > 0 ? parts.join(" · ") : "Pi escrow and settlement"}
        </span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

/**
 * Money at a glance. With an amount to show it is the screen's one signature
 * surface: what's been paid, what's held, what's on its way, and where it goes.
 * With nothing to show it shrinks to where payouts go (or the account alert).
 */
export function MoneyCard({
  summary,
  account,
  updated,
  firstNeedsAccountBrand,
  onTile,
  onManageAccount,
  onRetryAccount,
  onHowPayouts,
}: {
  summary: MoneySummary;
  account: AccountView;
  /** "just now", "5 minutes ago". */
  updated: string;
  firstNeedsAccountBrand: string | null;
  onTile: (tab: CollabTab) => void;
  onManageAccount: () => void;
  onRetryAccount: () => void;
  onHowPayouts: () => void;
}) {
  const { paid, held, onTheWay } = summary;
  const alert = showsAccountAlert(summary, account);
  const compact = moneyMode(summary) === "compact";
  const accountBlock = alert ? (
    <AccountAlert
      count={summary.blocked.needsAccount.length}
      brand={firstNeedsAccountBrand}
      onManage={onManageAccount}
      className={compact ? "rounded-3xl p-5" : undefined}
    />
  ) : (
    <AccountRow
      account={account}
      summary={summary}
      onManage={onManageAccount}
      onRetry={onRetryAccount}
    />
  );

  if (compact) {
    const pi = summary.piCollabs > 0;
    return alert ? (
      <section id="money" aria-label="Your payouts">
        {accountBlock}
        {pi && (
          <div className="mt-2 rounded-3xl bg-surface px-4 py-1 ring-1 ring-inset ring-border/60">
            <PiRow summary={summary} />
          </div>
        )}
      </section>
    ) : (
      <section
        id="money"
        aria-label="Your payouts"
        className="rounded-3xl bg-surface px-4 py-1.5 ring-1 ring-inset ring-border/60"
      >
        {accountBlock}
        {pi && (
          <div className="mt-1 border-t border-border/60 pt-1">
            <PiRow summary={summary} />
          </div>
        )}
      </section>
    );
  }

  const hasPaid = paid.lines.length > 0 || paid.unknown > 0;
  const heldHasAmount = held.lines.length > 0;
  return (
    <section
      id="money"
      aria-labelledby="money-title"
      className="relative overflow-hidden rounded-3xl bg-[linear-gradient(160deg,oklch(0.31_0.085_45)_0%,oklch(0.22_0.03_50)_42%,var(--surface)_78%)] p-5 shadow-card ring-1 ring-inset ring-white/10"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent"
      />
      <div className="relative">
        <div className="-mt-2 flex items-center justify-between gap-2">
          <h2 id="money-title" className={cn(EYEBROW, "text-foreground/75")}>
            {hasPaid ? "Paid to you" : "Your money"}
          </h2>
          <button
            type="button"
            onClick={onHowPayouts}
            className={cn(
              "-mr-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 text-[13px] font-semibold text-foreground/75",
              FOCUS,
            )}
          >
            <Info className="h-4 w-4" aria-hidden />
            How payouts work
          </button>
        </div>
        {hasPaid && (
          <div className="mt-1.5 space-y-1.5">
            {paid.lines.length > 0 ? (
              <>
                <MoreLines lines={paid.lines} render={(l) => <HeroLine line={l} />} />
                <p className="pt-1 text-[13px] leading-[18px] text-foreground/70">
                  From {plural(paid.known, "payout")} · Updated {updated}
                </p>
                {paid.unknown > 0 && (
                  <p className="text-[13px] leading-[18px] text-foreground/70">
                    + {plural(paid.unknown, "paid collab")} without an amount on record
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="font-display text-[28px] font-bold leading-9">
                  {plural(paid.unknown, "paid collab")}
                </p>
                <p className="text-[13px] leading-[18px] text-foreground/70">
                  Amounts aren't on record for these.
                </p>
              </>
            )}
          </div>
        )}

        {held.count + onTheWay.count > 0 && (
          <dl className={cn("grid grid-cols-2 gap-2", hasPaid ? "mt-4" : "mt-2")}>
            <div className="contents">
              <dt className="sr-only">Held by SokoSauti</dt>
              <dd className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
                <Tile
                  label="Held"
                  lines={heldHasAmount ? held.lines : null}
                  value={held.count > 0 ? plural(held.count, "collab") : "None right now"}
                  sub={heldHasAmount ? plural(held.count, "collab") : null}
                  onClick={
                    held.count > 0 ? () => onTile(held.inTodo > 0 ? "todo" : "waiting") : undefined
                  }
                />
              </dd>
            </div>
            <div className="contents">
              <dt className="sr-only">On the way to you</dt>
              <dd className="grid min-w-0 grid-cols-[minmax(0,1fr)]">
                <Tile
                  label="On the way"
                  lines={onTheWay.lines}
                  value={onTheWay.count > 0 ? plural(onTheWay.count, "payout") : "None right now"}
                  sub={onTheWay.count > 0 ? "Updates on its own" : null}
                  onClick={onTheWay.count > 0 ? () => onTile("waiting") : undefined}
                />
              </dd>
            </div>
          </dl>
        )}
        {heldHasAmount && (
          <p className="mt-3 text-[13px] leading-[18px] text-foreground/70">
            Held amounts are deal values, before the 5% SokoSauti fee.
          </p>
        )}

        <div className="mt-4 border-t border-white/10 pt-2">{accountBlock}</div>

        {summary.piCollabs > 0 && (
          <div className="mt-1 border-t border-white/10 pt-1">
            <PiRow summary={summary} />
          </div>
        )}
      </div>
    </section>
  );
}
