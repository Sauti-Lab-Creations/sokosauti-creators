# Creator Hub Connect — Guidelines

## Components

The design system exports these components — import them from `@ws-xzzkfwjks59khpwegmby/fea73871-7804-43e3-ab8d-22b16bb2a9fc` and compose them before building anything from scratch:

`AdaptiveVideo`, `AppShell`, `BottomNav`, `CategoryChips`, `ChainTxLink`, `Constants`, `ContentCard`, `DeliverableList`, `EmailChangeEmail`, `EscrowBadge`, `InviteEmail`, `KiteShareIcon`, `LinksWorkspace`, `MagicLinkEmail`, `NotificationsSheet`, `PayoutPanel`, `PayoutReceipt`, `PaystackUpgradeCard`, `PhaseBadge`, `PiAutoAuth`, `PostDetailSheet`, `ReauthenticationEmail`, `RecoveryEmail`, `SearchBar`, `SignupEmail`, `Skeleton`, `StoryRail`, `VerifiedBadge`, `VideoNormalizerWorker`, `WalletPill`, `WalletWarning`

Per-component details (import stanzas, props, variants, examples) live in `.lovable/rules/libraries/{slug}/components.md` — on disk, not auto-loaded. Read that file or the component source when the name alone isn't enough.

## Theme Files

The design system's theme is delivered through the following files. The author's original source files carry the full wiring the design system needs — variable declarations, framework-specific directives, provider objects, etc. — and are the canonical import target.

- `@ws-xzzkfwjks59khpwegmby/fea73871-7804-43e3-ab8d-22b16bb2a9fc/styles.css` (source — preferred import)
- `@ws-xzzkfwjks59khpwegmby/fea73871-7804-43e3-ab8d-22b16bb2a9fc/dist/tokens.css` (auto-generated flat list of CSS custom properties — a raw-values fallback only; does NOT carry framework-specific wiring that the source files above provide)

