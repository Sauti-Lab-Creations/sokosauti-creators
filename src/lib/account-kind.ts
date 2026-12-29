// Two kinds of account use this app. A creator signs up here; a brand signs in with its SokoSauti
// business username (brand sign-in, src/lib/brand-auth.functions.ts), which writes its
// `brand_identities` row and its `user_roles` role `brand`. There is no account-type column:
// the kind is read from those two rows (src/lib/account-kind.server.ts).
//
// Owner, 2 Nov 2026: "when a brand is upgrading to premium do not LIST brand in the creator
// directory", and the Premium benefits must say what each kind really gets. So:
//  - only a creator is ever listed in SokoSauti's Creator Directory (src/lib/directory.server.ts);
//  - each kind sees its own Premium benefit list (src/components/billing/copy.ts).

export type AccountKind = "creator" | "brand";
