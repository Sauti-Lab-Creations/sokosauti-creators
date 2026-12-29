import { useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { Gift, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { redeemCreatorYearlyPromo } from '@/lib/billing/promo.functions';
import type { Billing } from '@/lib/billing/pricing';
import { userFacingMessage } from '@/lib/userFacingError';
import { formatPlanDate } from './premium-status';

export function PromoField({ billing, onApplied }: { billing: Billing; onApplied: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const redeem = useServerFn(redeemCreatorYearlyPromo);
  return (
    <form data-web-only className="space-y-2 border-y border-border py-4" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      setBusy(true); setMessage(''); setFailed(false);
      try {
        const result = await redeem({ data: { code, billing } });
        setMessage(`Your free year is active. Premium ends on ${formatPlanDate(result.expiresAt)}. No automatic charge.`);
        onApplied();
      } catch (error) {
        setFailed(true);
        setMessage(userFacingMessage(error, "We couldn't apply your code. Try again."));
      } finally { setBusy(false); }
    }}>
      <label htmlFor="premium-promo" className="flex items-center gap-2 text-sm font-semibold"><Gift className="h-4 w-4 text-primary" aria-hidden />Promo code</label>
      <div className="flex gap-2">
        <input id="premium-promo" value={code} onChange={(event) => { setCode(event.target.value); setMessage(''); }} maxLength={80} autoCapitalize="none" autoCorrect="off" spellCheck={false} className="min-w-0 flex-1 rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus:ring-2 focus:ring-ring" />
        <Button type="submit" disabled={busy || !code.trim()}>{busy ? <Loader2 className="animate-spin" aria-label="Applying" /> : 'Apply'}</Button>
      </div>
      <p className="text-xs text-muted-foreground">Yearly Creator Premium · 100% off your first gift year · No payment details needed.</p>
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-sm text-destructive' : 'text-sm text-success'}>{message}</p>}
    </form>
  );
}