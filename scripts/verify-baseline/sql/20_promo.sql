-- What public.redeem_creator_yearly_promo does on a database built from the baseline plus
-- supabase/migrations/20261230000000_creator_yearly_launch_promo.sql. One transaction, rolled back.
-- Needs scripts/verify-0021/sql/02_helpers.sql (zz.ok, zz.raises, zz.as_user, zz.as_service, zz.as_owner).
\set ON_ERROR_STOP 1
BEGIN;

-- Six accounts. The auth trigger of the baseline (handle_new_user) makes each one's profile.
INSERT INTO auth.users (id, email) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'free@example.test'),      -- a creator on the free plan
  ('c0000000-0000-4000-8000-000000000002', 'paid@example.test'),      -- Premium for 30 more days, no renewal
  ('c0000000-0000-4000-8000-000000000003', 'renews@example.test'),    -- Premium that renews by itself
  ('c0000000-0000-4000-8000-000000000004', 'brand@example.test'),     -- a SokoSauti brand
  ('c0000000-0000-4000-8000-000000000005', 'held@example.test'),      -- suspended
  ('c0000000-0000-4000-8000-000000000006', 'off@example.test');       -- disabled
INSERT INTO public.premium_subscriptions (user_id, plan, status, billing_interval, payment_method, currency, amount_paid,
                                          started_at, current_period_start, current_period_end, expires_at, auto_renew)
VALUES ('c0000000-0000-4000-8000-000000000002', 'premium', 'active', 'monthly', 'paystack', 'KES', 500,
        now() - interval '1 day', now() - interval '1 day', now() + interval '30 days', now() + interval '30 days', false),
       ('c0000000-0000-4000-8000-000000000003', 'premium', 'active', 'monthly', 'paystack', 'KES', 500,
        now() - interval '1 day', now() - interval '1 day', now() + interval '30 days', now() + interval '30 days', true);
INSERT INTO public.user_roles (user_id, role) VALUES ('c0000000-0000-4000-8000-000000000004', 'brand');
INSERT INTO public.account_suspensions (user_id, reason) VALUES ('c0000000-0000-4000-8000-000000000005', 'test');
UPDATE public.profiles SET disabled = true WHERE id = 'c0000000-0000-4000-8000-000000000006';

SELECT zz.ok((SELECT count(*) FROM public.profiles WHERE id::text LIKE 'c0000000-0000-4000-8000-00000000000%') = 6,
             'F1 the six test accounts have a profile');

-- A visitor may not call it at all.
SET LOCAL ROLE anon;
SELECT zz.ok(zz.raises($$SELECT public.redeem_creator_yearly_promo('betacreator-100', 'yearly')$$) LIKE '42501 %',
             'P1 a visitor is refused (42501, no EXECUTE for anon)');
RESET ROLE;

-- The server may call it, and is told to sign in (it has no user).
SELECT zz.as_service();
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'yearly') = '{"ok": false, "reason": "signin"}'::jsonb,
             'P2 the service role may call it and gets reason signin');
SELECT zz.as_owner();

-- The free creator: a wrong code, the monthly plan, then the gift.
SELECT zz.as_user('c0000000-0000-4000-8000-000000000001');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-99', 'yearly') ->> 'reason' = 'invalid', 'P3 a wrong code: reason invalid');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'monthly') ->> 'reason' = 'yearly_only', 'P4 the monthly plan: reason yearly_only');
SELECT zz.as_owner();
SELECT zz.ok((SELECT count(*) FROM public.promo_redemptions) = 0 AND (SELECT count(*) FROM public.premium_subscriptions) = 2,
             'P5 the two refusals wrote nothing');
SELECT zz.as_user('c0000000-0000-4000-8000-000000000001');
CREATE TEMP TABLE promo_answer ON COMMIT DROP AS SELECT public.redeem_creator_yearly_promo('  BetaCreator-100 ', 'yearly') AS j;
SELECT zz.as_owner();
SELECT zz.ok((SELECT (j ->> 'ok')::boolean AND (j ->> 'amountPaid')::numeric = 0 AND (j ->> 'autoRenew')::boolean = false
                     AND (j ->> 'expiresAt')::timestamptz = now() + interval '1 year' FROM promo_answer),
             'P6 the gift (code typed with capitals and spaces): ok, nothing paid, no renewal, ends one year from now');
SELECT zz.ok((SELECT plan = 'premium' AND status = 'active' AND billing_interval = 'yearly' AND payment_method = 'promo'
                     AND payment_channel IS NULL AND amount_paid = 0 AND currency = 'KES' AND NOT auto_renew AND NOT cancel_at_period_end
                     AND started_at = now() AND current_period_start = now()
                     AND current_period_end = now() + interval '1 year' AND expires_at = now() + interval '1 year'
                     AND pending_plan IS NULL AND paystack_plan_code IS NULL
                FROM public.premium_subscriptions WHERE user_id = 'c0000000-0000-4000-8000-000000000001' AND environment = 'live'),
             'P7 the subscription row: Premium, yearly, paid by promo, KES 0, one year');
SELECT zz.ok((SELECT count(*) FROM public.promo_redemptions WHERE user_id = 'c0000000-0000-4000-8000-000000000001' AND code = 'betacreator-100') = 1,
             'P8 one redemption row for the account');
SELECT zz.ok((SELECT is_premium FROM public.profiles WHERE id = 'c0000000-0000-4000-8000-000000000001'),
             'P9 the profile shows Premium (the subscription trigger ran)');
SELECT zz.as_user('c0000000-0000-4000-8000-000000000001');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'yearly') ->> 'reason' = 'already_used', 'P10 a second try: reason already_used');
SELECT zz.as_owner();
SELECT zz.ok((SELECT count(*) FROM public.promo_redemptions) = 1
             AND (SELECT expires_at = now() + interval '1 year' FROM public.premium_subscriptions WHERE user_id = 'c0000000-0000-4000-8000-000000000001'),
             'P11 ... and it changed nothing');

-- Premium with 30 days left and no renewal: the year is added after what is already paid for.
SELECT zz.as_user('c0000000-0000-4000-8000-000000000002');
SELECT zz.ok((public.redeem_creator_yearly_promo('betacreator-100', 'yearly') ->> 'expiresAt')::timestamptz = now() + interval '30 days' + interval '1 year',
             'P12 a paid month still running is kept: the year starts when it ends');
-- Premium that renews by itself is asked to cancel the renewal first.
SELECT zz.as_user('c0000000-0000-4000-8000-000000000003');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'yearly') ->> 'reason' = 'cancel_renewal', 'P13 a renewing subscription: reason cancel_renewal');
-- A brand, a suspended account, a disabled account and a session with no profile get nothing.
SELECT zz.as_user('c0000000-0000-4000-8000-000000000004');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'yearly') ->> 'reason' = 'creator_only', 'P14 a brand: reason creator_only');
SELECT zz.as_user('c0000000-0000-4000-8000-000000000005');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'yearly') ->> 'reason' = 'unavailable', 'P15 a suspended account: reason unavailable');
SELECT zz.as_user('c0000000-0000-4000-8000-000000000006');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'yearly') ->> 'reason' = 'unavailable', 'P16 a disabled account: reason unavailable');
SELECT zz.as_user('c0000000-0000-4000-8000-0000000000ff');
SELECT zz.ok(public.redeem_creator_yearly_promo('betacreator-100', 'yearly') ->> 'reason' = 'unavailable', 'P17 a session with no profile: reason unavailable');
SELECT zz.as_owner();
SELECT zz.ok((SELECT count(*) FROM public.promo_redemptions) = 2
             AND (SELECT auto_renew AND payment_method = 'paystack' FROM public.premium_subscriptions WHERE user_id = 'c0000000-0000-4000-8000-000000000003')
             AND NOT EXISTS (SELECT 1 FROM public.premium_subscriptions WHERE plan = 'premium'
                              AND user_id IN ('c0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000006')),
             'P18 two redemptions in all; the renewing subscription is untouched; the refused accounts are not Premium');

ROLLBACK;
