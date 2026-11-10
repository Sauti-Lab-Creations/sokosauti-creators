import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type PayoutCurrency = "KES" | "NGN" | "GHS" | "ZAR";
export type PayoutType = "nuban" | "ghipss" | "kepss" | "basa" | "mobile_money";
export type PayoutAccount = {
  type: PayoutType;
  currency: PayoutCurrency;
  bank_name: string | null;
  account_name: string | null;
  account_last4: string | null;
  status: string | null;
  verified_at: string | null;
};

const Currency = z.enum(["KES", "NGN", "GHS", "ZAR"]);
const Type = z.enum(["nuban", "ghipss", "kepss", "basa", "mobile_money"]);
const AccountNumber = z.string().trim().regex(/^\d{6,20}$/, "Digits only");
const BankCode = z.string().trim().min(1).max(40);

const load = () => import("@/lib/payout.server");
const stepUp = () => import("@/lib/payout-stepup.server");

// Proof for changing or removing a saved account (payout-stepup.server.ts).
const Proof = {
  password: z.string().max(200).optional(),
  code: z.string().trim().max(10).optional(),
};

const masked = (a: PayoutAccount | null | undefined) =>
  a ? `${a.bank_name ?? "account"} •••• ${a.account_last4 ?? "----"}` : undefined;

/** Emails the creator a code that confirms a payout change. */
export const payoutSendCode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { verifiedCreatorEmail } = await load();
    const email = await verifiedCreatorEmail(context.userId);
    if (!email) {
      const { UserFacingError } = await import("@/lib/userFacingError");
      throw new UserFacingError("Your account has no verified email for a code. Use your password, or contact support.", "refused");
    }
    const { sendStepUpCode } = await stepUp();
    await sendStepUpCode(context.userId, email);
    return { sent_to: email.replace(/^(.).*(@.*)$/, "$1•••$2") };
  });

export const payoutProviders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ currency: Currency, type: Type }).parse(d))
  .handler(async ({ data }) => {
    const { callPayout } = await load();
    const r = await callPayout<{ providers?: Array<{ name: string; code: string }> }>({ action: "providers", ...data });
    return { providers: (r.providers ?? []).filter((p) => p && p.name && p.code) };
  });

export const payoutResolve = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ currency: Currency, type: Type, bank_code: BankCode, account_number: AccountNumber }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { callPayout } = await load();
    const r = await callPayout<{ resolvable?: boolean; account_name?: string }>({
      action: "resolve",
      creator_external_id: context.userId,
      ...data,
    });
    return { resolvable: r.resolvable === true, account_name: r.account_name ?? null };
  });

export const payoutSave = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        currency: Currency,
        type: Type,
        bank_code: BankCode,
        account_number: AccountNumber,
        account_name: z.string().trim().min(2).max(120),
        confirmed: z.literal(true),
        ...Proof,
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { callPayout, verifiedCreatorEmail } = await load();
    const { password, code, ...details } = data;
    // Replacing a saved account needs proof; the first one doesn't.
    const current = await callPayout<{ account?: PayoutAccount | null }>({
      action: "get",
      creator_external_id: context.userId,
    });
    const replacing = !!current.account;
    if (replacing) {
      const { requireStepUp } = await stepUp();
      await requireStepUp(context.userId, { password, code });
    }
    const email = await verifiedCreatorEmail(context.userId);
    const r = await callPayout<{ account?: PayoutAccount }>({
      action: "save",
      creator_external_id: context.userId,
      ...details,
      ...(email ? { email } : {}),
    });
    if (replacing) {
      const { notifyPayoutChange } = await stepUp();
      await notifyPayoutChange(context.userId, email, { kind: "changed", account: masked(r.account) });
    }
    if (email && r.account) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin.from("payout_email_sync").upsert({ creator_id: context.userId, email, synced_at: new Date().toISOString() });
    }
    return { account: r.account ?? null, receipt_email: email };
  });

export const payoutGet = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { callPayout, verifiedCreatorEmail, ensurePayoutEmailSynced } = await load();
    const r = await callPayout<{ account?: PayoutAccount | null }>({
      action: "get",
      creator_external_id: context.userId,
    });
    const account = r.account ?? null;
    const email = await verifiedCreatorEmail(context.userId);
    // Keeps SokoSauti's receipt email current (backfill + after email changes); never blocks.
    if (account && email) await ensurePayoutEmailSynced(context.userId, email).catch(() => {});
    return { account, receipt_email: email };
  });

export const payoutRemove = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object(Proof).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { callPayout, verifiedCreatorEmail } = await load();
    const { requireStepUp, notifyPayoutChange } = await stepUp();
    await requireStepUp(context.userId, data);
    await callPayout({ action: "remove", creator_external_id: context.userId });
    await notifyPayoutChange(context.userId, await verifiedCreatorEmail(context.userId), { kind: "removed" });
    return { ok: true };
  });
