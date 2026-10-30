// Test doubles for the billing suites: an in-memory Supabase admin client that
// supports the query-builder calls the billing modules make, and a stub for
// Paystack's REST API behind global fetch.

import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";

type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;
type Result = { data: unknown; error: { code?: string; message: string } | null };

/** Unique keys per table, so inserts fail with 23505 like Postgres. */
const UNIQUES: Record<string, string[][]> = {
  premium_subscriptions: [["user_id", "environment"]],
  premium_subscription_secrets: [["user_id", "environment"]],
  paystack_plans: [["plan_code"]],
  payment_fulfillments: [["reference"]],
  premium_grants: [["paystack_reference"]],
  booking_invite_emails: [["booking_id"]],
  sync_request_log: [["request_id"]],
};

function asTime(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

function compare(a: unknown, b: unknown): number {
  const ta = asTime(a);
  const tb = asTime(b);
  if (ta != null && tb != null) return ta - tb;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/** PostgREST `.or()` filters of the form `col.op.value,col.op.value`. */
function parseOr(expr: string): Filter {
  const parts = expr.split(",").map((p) => {
    const first = p.indexOf(".");
    const second = p.indexOf(".", first + 1);
    const col = p.slice(0, first);
    const op = p.slice(first + 1, second);
    const value = p.slice(second + 1);
    return (row: Row) => {
      const v = row[col];
      switch (op) {
        case "is":
          return value === "null" ? v == null : String(v) === value;
        case "eq":
          return v != null && compare(v, value) === 0;
        case "lt":
          return v != null && compare(v, value) < 0;
        case "gt":
          return v != null && compare(v, value) > 0;
        default:
          throw new Error(`fake or(): unsupported op ${op}`);
      }
    };
  });
  return (row) => parts.some((f) => f(row));
}

export interface WriteRecord {
  table: string;
  op: "insert" | "update" | "upsert" | "delete";
  values?: unknown;
}

type RpcHandler = (args: Record<string, unknown>, db: FakeDb) => Result;

export class FakeDb {
  tables: Record<string, Row[]> = {};
  writes: WriteRecord[] = [];
  rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  rpcs: Record<string, RpcHandler> = {};
  private seq = 0;

  constructor() {
    this.rpcs["ensure_premium_row"] = (args) => {
      const userId = String(args["_user_id"]);
      if (!this.rows("premium_subscriptions").some((r) => r["user_id"] === userId)) {
        this.rows("premium_subscriptions").push(premiumRow({ user_id: userId }));
      }
      return { data: null, error: null };
    };
    // Rule 1 of the settle job is enough for these tests.
    this.rpcs["settle_premium_periods"] = (args) => {
      const now = Date.now();
      let ended = 0;
      for (const r of this.rows("premium_subscriptions")) {
        if (args["_user_id"] && r["user_id"] !== args["_user_id"]) continue;
        const end = asTime(r["current_period_end"] ?? r["expires_at"]);
        const endsNow =
          r["plan"] !== "free" &&
          end != null &&
          end <= now &&
          (r["pending_plan"] === "free" ||
            r["status"] === "past_due" ||
            r["payment_failed_at"] != null ||
            r["auto_renew"] === false);
        if (!endsNow) continue;
        Object.assign(r, {
          previous_plan: r["plan"],
          previous_plan_ended_at: r["current_period_end"],
          plan: "free",
          current_period_start: null,
          current_period_end: null,
          expires_at: null,
          billing_interval: null,
          auto_renew: false,
          cancel_at_period_end: false,
          pending_plan: null,
          pending_billing: null,
          pending_effective_at: null,
          pending_requested_at: null,
        });
        ended++;
      }
      return { data: { ended }, error: null };
    };
  }

  rows(table: string): Row[] {
    this.tables[table] ??= [];
    return this.tables[table];
  }

  seed(table: string, ...rows: Row[]): this {
    this.rows(table).push(...rows);
    return this;
  }

  nextId(): string {
    this.seq += 1;
    return `00000000-0000-4000-8000-${String(this.seq).padStart(12, "0")}`;
  }

  client(): SupabaseClient {
    const client = {
      from: (table: string) => new FakeQuery(this, table),
      rpc: async (name: string, args: Record<string, unknown> = {}) => {
        this.rpcCalls.push({ name, args });
        const handler = this.rpcs[name];
        if (!handler) return { data: null, error: { message: `fake rpc ${name} missing` } };
        return handler(args, this);
      },
    };
    return client as unknown as SupabaseClient;
  }

  violates(table: string, row: Row, except?: Row): string[] | null {
    for (const key of UNIQUES[table] ?? []) {
      if (key.some((k) => row[k] == null)) continue;
      const clash = this.rows(table).find((r) => r !== except && key.every((k) => r[k] === row[k]));
      if (clash) return key;
    }
    return null;
  }
}

class FakeQuery implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private filters: Filter[] = [];
  private values: Row | Row[] | undefined;
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private returning = false;
  private limitN: number | null = null;
  private single: "maybe" | "one" | null = null;
  private orderBy: { col: string; asc: boolean } | null = null;

  constructor(
    private db: FakeDb,
    private table: string,
  ) {}

  select(_cols?: string) {
    if (this.op !== "select") this.returning = true;
    return this;
  }
  insert(values: Row | Row[]) {
    this.op = "insert";
    this.values = values;
    return this;
  }
  update(values: Row) {
    this.op = "update";
    this.values = values;
    return this;
  }
  upsert(values: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = "upsert";
    this.values = values;
    this.upsertOpts = opts;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, value: unknown) {
    this.filters.push((r) => r[col] === value);
    return this;
  }
  neq(col: string, value: unknown) {
    this.filters.push((r) => r[col] !== value);
    return this;
  }
  in(col: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[col]));
    return this;
  }
  is(col: string, value: null) {
    this.filters.push((r) => (value === null ? r[col] == null : r[col] === value));
    return this;
  }
  gt(col: string, value: unknown) {
    this.filters.push((r) => r[col] != null && compare(r[col], value) > 0);
    return this;
  }
  lt(col: string, value: unknown) {
    this.filters.push((r) => r[col] != null && compare(r[col], value) < 0);
    return this;
  }
  lte(col: string, value: unknown) {
    this.filters.push((r) => r[col] != null && compare(r[col], value) <= 0);
    return this;
  }
  or(expr: string) {
    this.filters.push(parseOr(expr));
    return this;
  }
  /** Only `.not(col, "is", null)`. */
  not(col: string, op: string, value: unknown) {
    if (op !== "is" || value !== null) throw new Error(`fake not(): unsupported ${op}`);
    this.filters.push((r) => r[col] != null);
    return this;
  }
  order(col: string, opts: { ascending?: boolean; nullsFirst?: boolean } = {}) {
    this.orderBy = { col, asc: opts.ascending !== false };
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  maybeSingle() {
    this.single = "maybe";
    return this;
  }
  singleRow() {
    this.single = "one";
    return this;
  }

  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.exec())
      .then(onfulfilled, onrejected);
  }

  private matching(): Row[] {
    return this.db.rows(this.table).filter((r) => this.filters.every((f) => f(r)));
  }

  private shape(rows: Row[]): Result {
    let out = rows.map((r) => ({ ...r }));
    if (this.orderBy) {
      const { col, asc } = this.orderBy;
      out.sort((a, b) => (asc ? 1 : -1) * compare(a[col], b[col]));
    }
    if (this.limitN != null) out = out.slice(0, this.limitN);
    if (this.single) {
      if (out.length > 1) return { data: null, error: { message: "multiple rows" } };
      if (out.length === 0 && this.single === "one") {
        return { data: null, error: { message: "no rows" } };
      }
      return { data: out[0] ?? null, error: null };
    }
    return { data: out, error: null };
  }

  private exec(): Result {
    const list = (v: Row | Row[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
    switch (this.op) {
      case "select":
        return this.shape(this.matching());
      case "insert": {
        this.db.writes.push({ table: this.table, op: "insert", values: this.values });
        const inserted: Row[] = [];
        for (const v of list(this.values)) {
          const row = { id: this.db.nextId(), created_at: new Date().toISOString(), ...v };
          const clash = this.db.violates(this.table, row);
          if (clash) {
            return {
              data: null,
              error: { code: "23505", message: `duplicate key (${clash.join(", ")})` },
            };
          }
          this.db.rows(this.table).push(row);
          inserted.push(row);
        }
        return this.returning ? this.shape(inserted) : { data: null, error: null };
      }
      case "upsert": {
        this.db.writes.push({ table: this.table, op: "upsert", values: this.values });
        const keys = (this.upsertOpts.onConflict ?? "id").split(",").map((k) => k.trim());
        const written: Row[] = [];
        for (const v of list(this.values)) {
          const existing = this.db.rows(this.table).find((r) => keys.every((k) => r[k] === v[k]));
          if (existing) {
            if (this.upsertOpts.ignoreDuplicates) continue;
            Object.assign(existing, v);
            written.push(existing);
          } else {
            const row = { id: this.db.nextId(), created_at: new Date().toISOString(), ...v };
            this.db.rows(this.table).push(row);
            written.push(row);
          }
        }
        return this.returning ? this.shape(written) : { data: null, error: null };
      }
      case "update": {
        this.db.writes.push({ table: this.table, op: "update", values: this.values });
        const rows = this.matching();
        for (const r of rows) Object.assign(r, this.values);
        return this.returning ? this.shape(rows) : { data: null, error: null };
      }
      case "delete": {
        this.db.writes.push({ table: this.table, op: "delete" });
        const doomed = new Set(this.matching());
        this.db.tables[this.table] = this.db.rows(this.table).filter((r) => !doomed.has(r));
        return { data: null, error: null };
      }
    }
  }
}

/** A full premium_subscriptions row with the migration's defaults. */
export function premiumRow(over: Row = {}): Row {
  return {
    id: `row-${String(over["user_id"] ?? "x")}`,
    user_id: "u1",
    environment: "live",
    plan: "free",
    status: "active",
    currency: null,
    amount_paid: null,
    started_at: null,
    current_period_start: null,
    current_period_end: null,
    expires_at: null,
    cancel_at_period_end: false,
    billing_interval: null,
    payment_channel: null,
    payment_method: null,
    auto_renew: false,
    paystack_customer_code: null,
    paystack_subscription_code: null,
    paystack_email_token: null,
    paystack_plan_code: null,
    paystack_next_payment_date: null,
    paystack_card_brand: null,
    paystack_card_last4: null,
    pending_plan: null,
    pending_billing: null,
    pending_effective_at: null,
    pending_requested_at: null,
    previous_plan: null,
    previous_plan_ended_at: null,
    payment_failed_at: null,
    last_payment_reference: null,
    ...over,
  };
}

// ── Paystack ──────────────────────────────────────────────────────

export interface PaystackCall {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

export type PaystackReply = { status?: number; json: Record<string, unknown> };
export type PaystackRoute = (call: PaystackCall) => PaystackReply | undefined;

/**
 * Replaces global fetch with a Paystack stub. Routes are tried in order; an
 * unmatched call answers 404 so a missing route shows up as a test failure
 * rather than a network call.
 */
export function stubPaystack(...routes: PaystackRoute[]): PaystackCall[] {
  const calls: PaystackCall[] = [];
  const fetchStub = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    if (url.host !== "api.paystack.co") throw new Error(`unexpected fetch ${url.toString()}`);
    const call: PaystackCall = {
      method: init?.method ?? "GET",
      path: url.pathname + url.search,
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    };
    calls.push(call);
    for (const route of routes) {
      const reply = route(call);
      if (reply) {
        return new Response(JSON.stringify(reply.json), { status: reply.status ?? 200 });
      }
    }
    return new Response(JSON.stringify({ status: false, message: "Not found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchStub);
  return calls;
}

/** A route for one method + path (exact, or a prefix ending in '*'). */
export function on(
  method: string,
  path: string,
  reply: (call: PaystackCall) => PaystackReply,
): PaystackRoute {
  return (call) => {
    if (call.method !== method) return undefined;
    const hit = path.endsWith("*") ? call.path.startsWith(path.slice(0, -1)) : call.path === path;
    return hit ? reply(call) : undefined;
  };
}

export const ok = (data: unknown, message = "ok"): PaystackReply => ({
  json: { status: true, message, data },
});
