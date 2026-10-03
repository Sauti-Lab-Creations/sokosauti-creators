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
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { callPayout, verifiedCreatorEmail } = await load();
    const email = await verifiedCreatorEmail(context.userId);
    const r = await callPayout<{ account?: PayoutAccount }>({
      action: "save",
      creator_external_id: context.userId,
      ...data,
      ...(email ? { email } : {}),
    });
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
  .handler(async ({ context }) => {
    const { callPayout } = await load();
    await callPayout({ action: "remove", creator_external_id: context.userId });
    return { ok: true };
  });
