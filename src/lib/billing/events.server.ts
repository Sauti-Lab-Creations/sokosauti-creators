// Paystack events for creators Premium. SokoSauti owns the merchant account's
// only webhook URL and relays the events it routes to this app (HMAC-SHA256,
// X-Relay-Signature / X-Relay-Timestamp, PAYSTACK_RELAY_SECRET); the app's own
// direct webhook (HMAC-SHA512 with the Paystack secret) runs the same handler.
//
// The handler checks ownership again before touching anything (defence in
// depth: the merchant account is shared): creators metadata or reference,
// a creators plan code, or a subscription code on a premium_subscriptions
// row. Anything else answers 200 'ignored' with no database writes. Owned
// events are audited in paystack_events, then:
//  - charge.success → fulfillPremiumPayment (the only event that activates);
//  - subscription.create → adopt / refresh the subscription handle;
//  - subscription.disable / not_renew → Premium ends at the period end;
//  - invoice.create / update / payment_failed → token, next debit, failure mark.
// A throw answers 500, so SokoSauti answers 500 and Paystack redelivers; every
// step is idempotent. A port of SokoSauti's paystack-webhook.ts handlers.
// See docs/premium-lifecycle.md.

import type { SupabaseClient } from "@supabase/supabase-js";
import { verifyWebhookSignature } from "@/lib/paystack.server";
import { fulfillPremiumPayment, type FulfillResult, type PaystackTx } from "./fulfill.server";
import { isCreatorsMetadata, isCreatorsReference } from "./fulfill-rules";
import { channelFromPaystack, periodEnd } from "./plan-lifecycle";
import { findPaystackPlanByCode } from "./paystack-plans.server";
import {
  customerCodeShared,
  disableSubscription,
  ensureEmailToken,
  fetchSubscription,
  findActiveSubscriptions,
  pickRowByAuthorization,
  rowBySubscriptionCode,
  rowsByCustomerCode,
} from "./paystack-subscriptions.server";

const TABLE = "premium_subscriptions";
const SECRETS = "premium_subscription_secrets";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export type PaystackEventSource = "relay" | "direct";

export type CreatorsEventResult =
  | { outcome: "ignored"; event: string; reason: string }
  | { outcome: "handled"; event: string; fulfil?: FulfillResult };

const HANDLED_EVENTS = new Set([
  "charge.success",
  "subscription.create",
  "subscription.disable",
  "subscription.not_renew",
  "invoice.create",
  "invoice.update",
  "invoice.payment_failed",
]);

function subscriptionCodeOf(data: Json): string | null {
  return str(data["subscription_code"]) ?? str(obj(data["subscription"])["subscription_code"]);
}

/**
 * Whether an event belongs to creators Premium. Reads only (the plan lookup
 * caches a plan only when it is ours); throws when Paystack cannot be asked,
 * so the event is retried rather than dropped.
 */
export async function isCreatorsEvent(admin: SupabaseClient, evt: Json): Promise<boolean> {
  const event = str(evt["event"]) ?? "";
  const data = obj(evt["data"]);
  const planCode = str(obj(data["plan"])["plan_code"]);
  const subscriptionCode = subscriptionCodeOf(data);
  const ourPlan = async (code: string | null) =>
    !!code && !!(await findPaystackPlanByCode(admin, code));
  const ourRow = async () =>
    !!subscriptionCode && !!(await rowBySubscriptionCode(admin, subscriptionCode));

  if (event === "charge.success") {
    const invoiceMeta = obj(obj(data["invoice"])["metadata"]);
    if (
      isCreatorsMetadata(data["metadata"]) ||
      isCreatorsMetadata(invoiceMeta) ||
      isCreatorsReference(data["reference"])
    ) {
      return true;
    }
    if (await ourPlan(planCode)) return true;
    return ourRow();
  }
  if (event.startsWith("subscription.")) {
    if (await ourRow()) return true;
    return ourPlan(planCode);
  }
  if (event.startsWith("invoice.")) {
    if (await ourRow()) return true;
    if (planCode) return ourPlan(planCode);
    if (!subscriptionCode) return false;
    const live = await fetchSubscription(subscriptionCode);
    return ourPlan(live.planCode);
  }
  return false;
}

async function audit(admin: SupabaseClient, evt: Json, source: PaystackEventSource) {
  const data = obj(evt["data"]);
  try {
    const { error } = await admin.from("paystack_events").insert({
      event: str(evt["event"]) ?? "unknown",
      reference: str(data["reference"]),
      subscription_code: subscriptionCodeOf(data),
      customer_code: str(obj(data["customer"])["customer_code"]),
      source,
      payload: evt,
    });
    if (error) console.error("paystack event audit insert failed", error.message);
  } catch (e) {
    console.error("paystack event audit insert failed", e);
  }
}

async function handleSubscriptionCreate(admin: SupabaseClient, data: Json) {
  const subscriptionCode = str(data["subscription_code"]);
  const customerCode = str(obj(data["customer"])["customer_code"]);
  const planCode = str(obj(data["plan"])["plan_code"]);
  if (!subscriptionCode || !customerCode) return;

  // Two accounts can hold the same customer code (an email was reused); the
  // saved card authorization tells them apart, and the owner's own
  // charge.success writes it, so an ambiguous create is retried until it does.
  const rows = await rowsByCustomerCode(admin, customerCode);
  const authorization = obj(data["authorization"]);
  const row = await pickRowByAuthorization(
    admin,
    rows,
    str(authorization["authorization_code"]) ?? null,
  );
  if (!row) {
    // Checkout writes the customer code before payment and charge.success
    // writes it too, so a retry in a few minutes will match; a plan that is
    // not ours is somebody else's subscription on the shared merchant account.
    if (planCode && (await findPaystackPlanByCode(admin, planCode))) {
      throw new Error(
        `subscription.create ${rows.length > 1 ? "ambiguous" : "unmatched"} customer ${customerCode}`,
      );
    }
    return;
  }

  const emailToken = str(data["email_token"]);
  const nextPaymentDate = str(data["next_payment_date"]);
  const now = new Date().toISOString();

  // A suspended account (src/lib/reports.server.ts) is never subscribed: the
  // subscription is stopped, not adopted. A failed lookup, a missing token or
  // a refused disable throws, so Paystack sends the event again.
  const { data: suspension, error: suspensionErr } = await admin
    .from("account_suspensions")
    .select("user_id")
    .eq("user_id", row.user_id)
    .maybeSingle();
  if (suspensionErr) throw suspensionErr;
  if (suspension) {
    // subscription.create rarely carries the email token: read it from Paystack.
    let token = emailToken;
    if (!token) {
      const current = await fetchSubscription(subscriptionCode);
      if (!current.live) {
        console.error("subscription.create for a suspended account: not adopted, already stopped", {
          userId: row.user_id,
          subscriptionCode,
          status: current.status,
        });
        return;
      }
      token = current.emailToken;
    }
    if (!token) {
      throw new Error(
        `subscription.create for suspended ${row.user_id}: no email token to stop ${subscriptionCode}`,
      );
    }
    const stopped = await disableSubscription(subscriptionCode, token);
    if (!stopped.ok) {
      throw new Error(
        `subscription.create for suspended ${row.user_id}: ${subscriptionCode} not stopped (${stopped.message})`,
      );
    }
    console.error("subscription.create for a suspended account: not adopted, stopped", {
      userId: row.user_id,
      subscriptionCode,
    });
    return;
  }

  if (row.paystack_subscription_code === subscriptionCode) {
    // One we created ourselves with start_date, or a retry: refresh only.
    const update: Record<string, unknown> = { cancel_at_period_end: false, updated_at: now };
    if (nextPaymentDate) update["paystack_next_payment_date"] = nextPaymentDate;
    if (planCode) update["paystack_plan_code"] = planCode;
    if (emailToken) update["paystack_email_token"] = emailToken;
    const { error } = await admin.from(TABLE).update(update).eq("id", row.id);
    if (error) throw error;
    // One subscription per account: fulfilment disables the one that billed
    // before it created this one, and this is the retry when that failed.
    // Only this customer's own subscriptions, and only on creators plans
    // (findActiveSubscriptions filters; SokoSauti's stay untouched).
    const customerId = Number(obj(data["customer"])["id"]);
    if (
      Number.isFinite(customerId) &&
      customerId > 0 &&
      !(await customerCodeShared(admin, customerCode, row.user_id))
    ) {
      try {
        for (const s of await findActiveSubscriptions(admin, { customerId })) {
          if (s.subscriptionCode === subscriptionCode) continue;
          const token =
            s.emailToken ??
            (await ensureEmailToken(admin, {
              user_id: row.user_id,
              paystack_subscription_code: s.subscriptionCode,
              paystack_email_token: null,
            }));
          const r = token
            ? await disableSubscription(s.subscriptionCode, token)
            : { ok: false, message: "no email token" };
          if (!r.ok) {
            console.warn("paystack event: extra subscription disable failed", {
              code: s.subscriptionCode,
              message: r.message,
            });
          }
        }
      } catch (e) {
        console.warn("paystack event: extra subscription sweep failed", {
          code: subscriptionCode,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    return;
  }

  // The newest subscription is the one that bills next, provided it is on a
  // creators plan and Paystack still bills it: a re-delivered create for a
  // subscription already retired must not replace the live handle.
  if (planCode && !(await findPaystackPlanByCode(admin, planCode))) return;
  const live = await fetchSubscription(subscriptionCode);
  if (!live.live) {
    console.warn("paystack event: subscription.create for a subscription that no longer bills", {
      code: subscriptionCode,
      status: live.status,
    });
    return;
  }
  const reusable = authorization["reusable"] !== false;
  const update: Record<string, unknown> = {
    paystack_subscription_code: subscriptionCode,
    paystack_plan_code: planCode,
    paystack_next_payment_date: nextPaymentDate ?? live.nextPaymentDate,
    cancel_at_period_end: false,
    auto_renew: reusable,
    payment_channel: channelFromPaystack(str(authorization["channel"]) ?? "card"),
    updated_at: now,
  };
  // The published create payload has no email token; the fetch usually does.
  update["paystack_email_token"] = emailToken ?? live.emailToken ?? null;
  if (reusable) {
    update["paystack_card_brand"] = str(authorization["brand"]);
    update["paystack_card_last4"] = str(authorization["last4"]);
  }
  const { error } = await admin.from(TABLE).update(update).eq("id", row.id);
  if (error) throw error;

  const authorizationCode = str(authorization["authorization_code"]);
  if (reusable && authorizationCode) {
    const { error: secretErr } = await admin.from(SECRETS).upsert(
      {
        user_id: row.user_id,
        environment: "live",
        paystack_authorization_code: authorizationCode,
        updated_at: now,
      },
      { onConflict: "user_id,environment" },
    );
    if (secretErr) console.error("premium_subscription_secrets upsert failed", secretErr.message);
  }

  // Retire the previous subscription (this also retries a disable that failed during fulfilment).
  const previousCode = row.paystack_subscription_code;
  if (previousCode) {
    try {
      const token = await ensureEmailToken(admin, {
        user_id: row.user_id,
        paystack_subscription_code: previousCode,
        paystack_email_token: row.paystack_email_token,
      });
      if (!token) {
        console.warn("paystack event: previous subscription has no email token", {
          code: previousCode,
        });
      } else {
        const r = await disableSubscription(previousCode, token);
        if (!r.ok) {
          console.warn("paystack event: previous subscription disable failed", {
            code: previousCode,
            message: r.message,
          });
        }
      }
    } catch (e) {
      console.warn("paystack event: previous subscription retire failed", {
        code: previousCode,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
}

async function handleSubscriptionStop(admin: SupabaseClient, event: string, data: Json) {
  const subscriptionCode = str(data["subscription_code"]);
  if (!subscriptionCode) return;
  const row = await rowBySubscriptionCode(admin, subscriptionCode);
  if (!row) return;

  const now = new Date();
  const update: Record<string, unknown> = {
    cancel_at_period_end: true,
    auto_renew: false,
    updated_at: now.toISOString(),
  };
  if (!row.pending_plan) {
    // Nothing scheduled by us: the period simply ends, then Free.
    const end = periodEnd(row);
    update["pending_plan"] = "free";
    update["pending_billing"] = null;
    update["pending_effective_at"] = end ? end.toISOString() : null;
    update["pending_requested_at"] = now.toISOString();
  }
  if (event === "subscription.disable") update["paystack_next_payment_date"] = null;
  // Compare-and-set: a retired code's late event must not touch a row whose
  // handle has moved on since the row was read.
  const { error } = await admin
    .from(TABLE)
    .update(update)
    .eq("id", row.id)
    .eq("paystack_subscription_code", subscriptionCode);
  if (error) throw error;

  if (event === "subscription.disable") {
    // An already-ended period applies at once instead of at the next cron run.
    const { error: settleErr } = await admin.rpc("settle_premium_periods", {
      _user_id: row.user_id,
    });
    if (settleErr) throw settleErr;
  }
}

async function handleInvoice(admin: SupabaseClient, event: string, data: Json) {
  const sub = obj(data["subscription"]);
  const subscriptionCode = str(sub["subscription_code"]) ?? str(data["subscription_code"]);
  if (!subscriptionCode) return;
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
  const emailToken = str(sub["email_token"]) ?? str(data["email_token"]);
  const nextPaymentDate = str(sub["next_payment_date"]) ?? str(data["next_payment_date"]);
  if (emailToken) update["paystack_email_token"] = emailToken;
  if (nextPaymentDate) update["paystack_next_payment_date"] = nextPaymentDate;
  const { error } = await admin
    .from(TABLE)
    .update(update)
    .eq("paystack_subscription_code", subscriptionCode)
    .eq("environment", "live");
  if (error) throw error;

  // Status stays active: the page and the settle job read payment_failed_at.
  // Paystack redelivers an event we answered 5xx for days later, frozen at the
  // time of the failure; an activation since then (started_at) outranks it.
  if (event === "invoice.payment_failed") {
    const failedAt = str(data["created_at"]) ?? new Date().toISOString();
    const { error: failErr } = await admin
      .from(TABLE)
      .update({ payment_failed_at: failedAt, updated_at: new Date().toISOString() })
      .eq("paystack_subscription_code", subscriptionCode)
      .eq("environment", "live")
      .or(`started_at.is.null,started_at.lt.${failedAt}`);
    if (failErr) throw failErr;
  }
}

/**
 * Applies one Paystack event to creators Premium, after checking it is ours.
 * Throws on any failure that a retry can fix (the caller answers 500).
 */
export async function handleCreatorsPaystackEvent(
  admin: SupabaseClient,
  evt: Json,
  source: PaystackEventSource,
): Promise<CreatorsEventResult> {
  const event = str(evt["event"]) ?? "unknown";
  const data = obj(evt["data"]);
  if (!HANDLED_EVENTS.has(event)) return { outcome: "ignored", event, reason: "unhandled_event" };
  const reference = str(data["reference"]);
  if (event === "charge.success" && (data["status"] !== "success" || !reference)) {
    return { outcome: "ignored", event, reason: "not_successful" };
  }
  if (!(await isCreatorsEvent(admin, evt))) {
    return { outcome: "ignored", event, reason: "not_creators" };
  }

  await audit(admin, evt, source);

  if (event === "charge.success") {
    const invoiceMeta = obj(obj(data["invoice"])["metadata"]);
    // Subscription charges carry `plan` as an object; a plain charge has {}.
    const plan = obj(data["plan"]);
    const tx: PaystackTx = {
      reference: reference as string,
      status: data["status"],
      amount: data["amount"],
      currency: data["currency"],
      metadata: data["metadata"],
      customer: data["customer"],
      channel: data["channel"],
      paid_at: data["paid_at"],
      authorization: data["authorization"],
      plan: Object.keys(plan).length ? plan : undefined,
    };
    const result = await fulfillPremiumPayment(admin, {
      tx,
      source,
      event,
      fallbackMeta: invoiceMeta,
      subscriptionCode: subscriptionCodeOf(data),
      emailToken: str(data["email_token"]),
    });
    if (result.outcome === "rejected" || result.outcome === "ignored") {
      console.warn("paystack event: not fulfilled", { event, reference, ...result });
    }
    return { outcome: "handled", event, fulfil: result };
  }

  if (event === "subscription.create") {
    await handleSubscriptionCreate(admin, data);
  } else if (event === "subscription.disable" || event === "subscription.not_renew") {
    await handleSubscriptionStop(admin, event, data);
  } else {
    await handleInvoice(admin, event, data);
  }
  return { outcome: "handled", event };
}

// ── HTTP: the relay and the direct webhook ─────────────────────────

const MAX_RELAY_SKEW_MS = 5 * 60 * 1000;

async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * SokoSauti's relay signature: X-Relay-Signature = 'sha256=' + hex
 * HMAC-SHA256(secret, `${X-Relay-Timestamp}.${raw body}`). The timestamp is
 * inside the signed string, so it cannot be replaced; it must be within five
 * minutes of now.
 */
export async function verifyRelaySignature(
  raw: string,
  signatureHeader: string | null,
  timestampHeader: string | null,
  secret: string,
  now: number = Date.now(),
): Promise<"ok" | "stale" | "invalid"> {
  const ts = Number(timestampHeader ?? "");
  if (!timestampHeader || !Number.isFinite(ts) || Math.abs(now - ts) > MAX_RELAY_SKEW_MS) {
    return "stale";
  }
  const expected = await hmacSha256Hex(secret, `${timestampHeader}.${raw}`);
  const provided = (signatureHeader ?? "").replace(/^sha256=/, "");
  return timingSafeEqual(expected, provided) ? "ok" : "invalid";
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function dispatch(
  raw: string,
  source: PaystackEventSource,
  admin?: SupabaseClient,
): Promise<Response> {
  let evt: Json;
  try {
    evt = obj(JSON.parse(raw));
  } catch {
    return new Response("bad json", { status: 400 });
  }
  try {
    const client: SupabaseClient =
      admin ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
    const result = await handleCreatorsPaystackEvent(client, evt, source);
    return json({ received: true, ...result }, 200);
  } catch (e) {
    // Every step is idempotent, so let Paystack (through SokoSauti) retry
    // rather than lose a payment.
    console.error(`[paystack ${source}] handler error`, e);
    return json({ received: false, error: "processing_failed" }, 500);
  }
}

/** POST /api/public/webhooks/paystack-relay: events SokoSauti routed to this app. */
export async function handleRelayRequest(
  request: Request,
  admin?: SupabaseClient,
): Promise<Response> {
  const secret = process.env.PAYSTACK_RELAY_SECRET;
  if (!secret) {
    console.error("[paystack-relay] PAYSTACK_RELAY_SECRET not configured");
    return new Response("server not configured", { status: 503 });
  }
  const raw = await request.text();
  const check = await verifyRelaySignature(
    raw,
    request.headers.get("x-relay-signature"),
    request.headers.get("x-relay-timestamp"),
    secret,
  );
  if (check === "stale") return new Response("stale or missing timestamp", { status: 401 });
  if (check === "invalid") return new Response("invalid signature", { status: 401 });
  return dispatch(raw, "relay", admin);
}

/** POST /api/public/webhooks/paystack: Paystack directly (HMAC-SHA512 with the secret key). */
export async function handleDirectWebhookRequest(
  request: Request,
  admin?: SupabaseClient,
): Promise<Response> {
  const raw = await request.text();
  let valid: boolean;
  try {
    valid = await verifyWebhookSignature(raw, request.headers.get("x-paystack-signature"));
  } catch (e) {
    console.error("[paystack webhook] signature check unavailable", e);
    return new Response("server not configured", { status: 503 });
  }
  if (!valid) return new Response("invalid signature", { status: 401 });
  return dispatch(raw, "direct", admin);
}
