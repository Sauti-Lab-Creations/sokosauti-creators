import { describe, expect, it } from 'vitest';
import { CREATOR_YEARLY_CODE, promoInputReason } from '../../src/lib/billing/promo';

describe('creator yearly launch code', () => {
  it('accepts betacreator-100 for yearly Premium', () => {
    expect(CREATOR_YEARLY_CODE).toBe('betacreator-100');
    expect(promoInputReason('betacreator-100', 'yearly')).toBeNull();
  });
  it('never applies the yearly gift to monthly billing', () => {
    expect(promoInputReason('betacreator-100', 'monthly')).toBe('yearly_only');
  });
  it('rejects another code', () => {
    expect(promoInputReason('betacreator-50', 'yearly')).toBe('invalid');
  });
  it('accepts pasted spaces and letter case', () => {
    expect(promoInputReason(' BETACREATOR-100 ', 'yearly')).toBeNull();
  });
});