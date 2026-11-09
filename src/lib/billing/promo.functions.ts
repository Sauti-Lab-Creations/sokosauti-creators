import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { UserFacingError } from '@/lib/userFacingError';
import { PROMO_WORDS, promoInputReason } from './promo';

export const redeemCreatorYearlyPromo = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ code: z.string().max(80), billing: z.enum(['monthly', 'yearly']) }))
  .handler(async ({ context, data }) => {
    const invalid = promoInputReason(data.code, data.billing);
    if (invalid) throw new UserFacingError(PROMO_WORDS[invalid], invalid);
    const db = context.supabase as unknown as SupabaseClient;
    const { data: result, error } = await db.rpc('redeem_creator_yearly_promo', {
      _code: data.code.trim().toLowerCase(), _billing: data.billing,
    });
    if (error) {
      console.error('[promo] redemption failed', error);
      throw new UserFacingError("We couldn't apply your code. Try again.", 'promo_failed');
    }
    const outcome = result as { ok: boolean; reason?: string; expiresAt?: string } | null;
    if (!outcome?.ok || !outcome.expiresAt) {
      const reason = outcome?.reason ?? 'promo_failed';
      throw new UserFacingError(PROMO_WORDS[reason] ?? "We couldn't apply your code. Try again.", reason);
    }
    const { pushPremiumToDirectory } = await import('./activate.server');
    await pushPremiumToDirectory(context.userId);
    return { expiresAt: outcome.expiresAt };
  });