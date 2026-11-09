import type { Billing } from './pricing';

export const CREATOR_YEARLY_CODE = 'betacreator-100';
export const PROMO_WORDS: Record<string, string> = {
  signin: 'Sign in to apply your code.',
  invalid: 'That promo code is not valid.',
  yearly_only: 'Select Yearly to apply this code.',
  unavailable: 'This account cannot use the promotion right now.',
  creator_only: 'This promotion is for creator accounts only.',
  already_used: 'You have already used this code on your account.',
  cancel_renewal: 'Cancel your automatic renewal in Premium settings first, then apply your code. Your current Premium time stays yours.',
};

export function promoInputReason(code: string, billing: Billing): string | null {
  if (code.trim().toLowerCase() !== CREATOR_YEARLY_CODE) return 'invalid';
  return billing === 'yearly' ? null : 'yearly_only';
}