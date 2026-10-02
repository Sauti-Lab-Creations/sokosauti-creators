# Pi payout and testnet Premium changes

## Build
- Remove the saved Pi wallet badge from the rate-card summary.
- Keep payout methods together, ordered Bank account, Mobile money, then Pi wallet.
- Make Pi wallet unavailable for now and label it “Coming soon”; remove Pi address editing and saving from the rate-card editor.
- Preserve existing saved Pi wallet data so it can be used later for eligible Pi-funded campaigns.

## Premium safety
- Continue completing and recording Pi testnet payments for testing.
- Never create or activate Premium access from a testnet payment.
- Update testnet payment messaging so it clearly says no Premium access is granted.
- Add a database-side safeguard so even a mistaken future call cannot activate Premium for a testnet payment.

## Verify
- Check the Collaborations payout order and disabled Pi state.
- Check that the rate-card summary has no Pi address.
- Confirm the app builds and the testnet completion path contains no Premium activation.
