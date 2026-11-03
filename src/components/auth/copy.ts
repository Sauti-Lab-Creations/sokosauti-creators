// Every string the sign-in, sign-up, forgot and reset pages show (creators-social SPEC §4.6). `{name}`
// marks a variable, filled by `t(key, vars)`; `[words]` marks the words of a link or button inside a
// sentence, drawn by `rich()` (./rich.tsx). The app shows English (`en`); `sw` holds Swahili drafts
// for the translator pass, the app's copy pattern (src/components/create/copy.ts). tests/auth/copy.test.ts
// checks every `t("...")` in src/components/auth and the two auth routes against this file.

const en = {
  // Frame
  "home.a11y": "SokoSauti Creators home",
  "footer.label": "Legal",
  "footer.terms": "Terms",
  "footer.privacy": "Privacy",
  "footer.safety": "Child safety",
  "footer.help": "Help",

  // Sign in
  "in.title": "Welcome back.",
  "in.lede": "Sign in with your username or email.",
  "id.label": "Username or email",
  "id.ph": "@username or name@email.com",
  "id.help": "Brands: use your SokoSauti business username.",
  "pw.label": "Password",
  "pw.new": "New password",
  "pw.show": "Show password",
  "pw.hide": "Hide password",
  "pw.caps": "Caps Lock is on.",
  "pw.rule": "At least {n} characters",
  "pw.short": "Use at least {n} characters.",
  "pw.weak": "Choose a stronger password: longer, with letters, numbers and symbols.",
  "pw.same": "Choose a password you haven't used for this account.",
  "forgot.link": "Forgot password?",
  "in.cta": "Sign in",
  "in.busy": "Signing in…",
  or: "or",
  orEmail: "or sign up with email",
  google: "Continue with Google",
  "google.busy": "Opening Google…",
  "google.err.title": "Google sign-in didn't work.",
  "google.err.body": "Try again, or use your username or email.",
  "switch.new": "New here? [Create account]",
  "err.creds.title": "Incorrect username or password.",
  "err.creds.body": "Check both and try again, or [reset your password].",
  "err.rate.title": "Too many attempts.",
  "err.rate.body": "Please wait and try again.",
  "err.network.title": "We couldn't reach SokoSauti.",
  "err.network.body": "Check your connection and try again.",
  "err.internal.title": "Something went wrong on our side.",
  "err.internal.body": "Try again.",
  "err.suspended.title": "This account is suspended.",
  "err.suspended.body": "Contact {email}.",
  "err.brandTaken.title": "Your business username is already used here.",
  "err.brandTaken.body": "Another SokoSauti Creators account has it. Contact {email}.",
  "err.idEmpty": "Enter your username or email.",
  "err.pwEmpty": "Enter your password.",
  "app.new": "New to SokoSauti Creators?",
  "app.cta": "Create your account",

  // Sign up, step 1
  "up.rail": "Step {n} of 2",
  "up.railDone": "Next: confirm your email",
  "up.title": "Become a creator.",
  "name.label": "Display name",
  optional: "Optional",
  "name.ph": "Display name",
  "handle.label": "Username",
  "handle.ph": "yourname",
  "handle.help": "3 to 24 letters, numbers or _. It's also your page's link.",
  "handle.checking": "Checking @{h}…",
  "handle.ok": "{handle} is available.",
  "handle.taken": "@{h} is taken. Try one of these:",
  "handle.takenNone": "@{h} is taken. Try another.",
  "handle.race": "@{h} was just taken. Try one of these:",
  "handle.raceNone": "@{h} was just taken. Try another.",
  "handle.short": "Use at least 3 characters.",
  "handle.empty": "Choose a username.",
  "handle.error": "We couldn't check @{h} right now.",
  "handle.retry": "Check again",
  "handle.free.a11y": "Free usernames",
  "page.cap": "Your page",
  "page.name": "Your name",
  "page.handle": "yourname",
  continue: "Continue",
  "switch.have": "Already a creator? [Sign in]",

  // The Google agreement sheet
  "sheet.title": "One thing first",
  "sheet.body": "To create your account with Google, agree to both.",
  "sheet.err": "Tick both boxes to continue.",
  "sheet.later": "Not now",

  // Sign up, step 2
  "up2.title": "Last step.",
  "up2.titleName": "Last step, {first}.",
  "up2.lede": "You'll sign in with these. We'll email you a link to confirm.",
  "chip.change": "Change",
  "chip.a11y": "Profile: {name}, @{h}. Change",
  "email.label": "Email",
  "email.ph": "name@email.com",
  "email.empty": "Enter your email address.",
  "email.bad": "Enter a full email address, like name@example.com.",
  "agree.legend": "Agreement",
  "agree.privacy": "I agree to the [Privacy Policy]",
  "agree.terms": "I agree to the [Terms & Conditions]",
  "agree.err": "Tick both boxes to create your account.",
  "up.cta": "Create account",
  "up.busy": "Creating your account…",
  "up.limit.title": "We can't send more emails right now.",
  "up.limit.body": "Try again in a few minutes.",
  "up.failed.title": "We couldn't create your account.",
  "up.failed.body": "Check your connection and try again.",

  // Check your email (sign-up)
  "sent.title": "Check your email.",
  "sent.lede": "We sent a link to {email} from {sender}. Tap it to activate your account.",
  "sent.1": "Open the email from SokoSauti",
  "sent.1sub": "Nothing after a few minutes? Look in spam.",
  "sent.2": "Tap the link in it",
  "sent.2sub": "It confirms your address and opens SokoSauti Creators.",
  "sent.3": "Sign in any time",
  "sent.3sub": "With this email or your @username, and the password you just set.",
  back: "Back to sign in",

  // Forgot password
  "forgot.title": "Reset your password.",
  "forgot.lede": "Enter the email on your account. We'll send a link to set a new password.",
  "forgot.cta": "Send reset link",
  "forgot.busy": "Sending…",
  "forgot.fromUser": "Reset links go to the email on your account, not to @{h}.",
  "forgot.brand": "Brand account? Your password is your SokoSauti password. Reset it on {site}.",
  "forgot.switch": "Remembered it? [Back to sign in]",
  "forgot.sent": "If an account uses {email}, a reset link is on its way from {sender}.",
  "forgot.s1": "Open the email",
  "forgot.s1sub": "It can take a minute. Check spam too.",
  "forgot.s2": "Tap the link and choose a new password",
  "forgot.s2sub": "At least {n} characters. You'll stay signed in.",

  // /reset-password
  "reset.wait": "Checking your link…",
  "reset.title": "Set a new password.",
  "reset.lede": "Choose one you don't use anywhere else. You'll stay signed in.",
  "reset.cta": "Save new password",
  "reset.busy": "Saving…",
  "reset.expired": "This link has expired.",
  "reset.expiredBody": "Reset links work once and for a limited time. Ask for a new one.",
  "reset.again": "Send a new link",
  "reset.done": "Password updated. You're signed in.",

  // The human check (sign-in, sign-up step 2, forgot; off until a site key is set)
  "check.tap": "Tap the box to confirm you're human.",
  "check.wait": "Checking…",
  "check.failed.title": "The security check didn't finish.",
  "check.failed.body": "Check your connection and try again.",
  "check.slow.title": "The security check is taking longer than usual.",
  "check.slow.body": "Check your connection and try again.",
  "check.blocked.title": "The security check couldn't load.",
  "check.blocked.body":
    "If you use an ad or content blocker, turn it off for this page, then try again.",
  "check.unsupported.title": "This browser can't run the security check.",
  "check.unsupported.body": "Update it, or use another browser.",
  "err.human.title": "Check that you're human, then try again.",
  "err.human.body": "If a box appears above the button, tap it first.",
} as const;

export type AuthCopyKey = keyof typeof en;

/**
 * Swahili drafts (SPEC §4.6) for the translator pass. Not shown yet: `t` reads `en`. `[...]` and
 * `{...}` must match the English line (tests/auth/copy.test.ts).
 */
const sw: Partial<Record<AuthCopyKey, string>> = {
  "home.a11y": "Ukurasa wa mwanzo wa SokoSauti Creators",
  "footer.label": "Kisheria",
  "footer.terms": "Masharti",
  "footer.privacy": "Faragha",
  "footer.safety": "Usalama wa watoto",
  "footer.help": "Msaada",
  "in.title": "Karibu tena.",
  "in.lede": "Ingia kwa jina lako la mtumiaji au barua pepe.",
  "id.label": "Jina la mtumiaji au barua pepe",
  "id.ph": "@jina au jina@barua.com",
  "id.help": "Chapa: tumia jina la biashara lako la SokoSauti.",
  "pw.label": "Nenosiri",
  "pw.new": "Nenosiri jipya",
  "pw.show": "Onyesha nenosiri",
  "pw.hide": "Ficha nenosiri",
  "pw.caps": "Caps Lock imewashwa.",
  "pw.rule": "Angalau herufi {n}",
  "pw.short": "Tumia angalau herufi {n}.",
  "pw.weak": "Chagua nenosiri imara zaidi: refu zaidi, lenye herufi, namba na alama.",
  "pw.same": "Chagua nenosiri ambalo hujalitumia kwa akaunti hii.",
  "forgot.link": "Umesahau nenosiri?",
  "in.cta": "Ingia",
  "in.busy": "Inaingia…",
  or: "au",
  orEmail: "au jisajili kwa barua pepe",
  google: "Endelea na Google",
  "google.busy": "Inafungua Google…",
  "google.err.title": "Kuingia kwa Google hakukufaulu.",
  "google.err.body": "Jaribu tena, au tumia jina la mtumiaji au barua pepe.",
  "switch.new": "Mgeni hapa? [Fungua akaunti]",
  "err.creds.title": "Jina la mtumiaji au nenosiri si sahihi.",
  "err.creds.body": "Kagua vyote viwili ujaribu tena, au [weka nenosiri jipya].",
  "err.rate.title": "Majaribio mengi mno.",
  "err.rate.body": "Tafadhali subiri kisha ujaribu tena.",
  "err.network.title": "Hatukuweza kufikia SokoSauti.",
  "err.network.body": "Kagua mtandao wako ujaribu tena.",
  "err.internal.title": "Kuna hitilafu upande wetu.",
  "err.internal.body": "Jaribu tena.",
  "err.suspended.title": "Akaunti hii imesimamishwa.",
  "err.suspended.body": "Wasiliana na {email}.",
  "err.brandTaken.title": "Jina lako la biashara tayari linatumika hapa.",
  "err.brandTaken.body": "Akaunti nyingine ya SokoSauti Creators inalitumia. Wasiliana na {email}.",
  "err.idEmpty": "Weka jina la mtumiaji au barua pepe.",
  "err.pwEmpty": "Weka nenosiri lako.",
  "app.new": "Mgeni kwenye SokoSauti Creators?",
  "app.cta": "Fungua akaunti yako",
  "up.rail": "Hatua {n} kati ya 2",
  "up.railDone": "Ifuatayo: thibitisha barua pepe yako",
  "up.title": "Kuwa mbunifu.",
  "name.label": "Jina la kuonyeshwa",
  optional: "Si lazima",
  "name.ph": "Jina la kuonyeshwa",
  "handle.label": "Jina la mtumiaji",
  "handle.ph": "jinalako",
  "handle.help": "Herufi, namba au _ 3 hadi 24. Pia ni kiungo cha ukurasa wako.",
  "handle.checking": "Inakagua @{h}…",
  "handle.ok": "{handle} linapatikana.",
  "handle.taken": "@{h} limeshachukuliwa. Jaribu mojawapo ya haya:",
  "handle.takenNone": "@{h} limeshachukuliwa. Jaribu jingine.",
  "handle.race": "@{h} limechukuliwa sasa hivi. Jaribu mojawapo ya haya:",
  "handle.raceNone": "@{h} limechukuliwa sasa hivi. Jaribu jingine.",
  "handle.short": "Tumia angalau herufi 3.",
  "handle.empty": "Chagua jina la mtumiaji.",
  "handle.error": "Hatukuweza kukagua @{h} sasa hivi.",
  "handle.retry": "Kagua tena",
  "handle.free.a11y": "Majina yanayopatikana",
  "page.cap": "Ukurasa wako",
  "page.name": "Jina lako",
  "page.handle": "jinalako",
  continue: "Endelea",
  "switch.have": "Tayari ni mbunifu? [Ingia]",
  "sheet.title": "Jambo moja kwanza",
  "sheet.body": "Ili kufungua akaunti kwa Google, kubali yote mawili.",
  "sheet.err": "Weka alama kwenye visanduku vyote viwili ili uendelee.",
  "sheet.later": "Si sasa",
  "up2.title": "Hatua ya mwisho.",
  "up2.titleName": "Hatua ya mwisho, {first}.",
  "up2.lede": "Utaingia kwa haya. Tutakutumia kiungo cha kuthibitisha kwa barua pepe.",
  "chip.change": "Badilisha",
  "chip.a11y": "Wasifu: {name}, @{h}. Badilisha",
  "email.label": "Barua pepe",
  "email.ph": "jina@barua.com",
  "email.empty": "Weka anwani yako ya barua pepe.",
  "email.bad": "Weka anwani kamili, kama jina@mfano.com.",
  "agree.legend": "Makubaliano",
  "agree.privacy": "Ninakubali [Sera ya Faragha]",
  "agree.terms": "Ninakubali [Sheria na Masharti]",
  "agree.err": "Weka alama kwenye visanduku vyote viwili ili kufungua akaunti yako.",
  "up.cta": "Fungua akaunti",
  "up.busy": "Inafungua akaunti yako…",
  "up.limit.title": "Hatuwezi kutuma barua pepe zaidi sasa hivi.",
  "up.limit.body": "Jaribu tena baada ya dakika chache.",
  "up.failed.title": "Hatukuweza kufungua akaunti yako.",
  "up.failed.body": "Kagua mtandao wako ujaribu tena.",
  "sent.title": "Angalia barua pepe yako.",
  "sent.lede": "Tumetuma kiungo kwa {email} kutoka {sender}. Kigonge ili kuwasha akaunti yako.",
  "sent.1": "Fungua barua pepe kutoka SokoSauti",
  "sent.1sub": "Hakuna kitu baada ya dakika chache? Angalia kwenye spam.",
  "sent.2": "Gusa kiungo kilichomo",
  "sent.2sub": "Kinathibitisha anwani yako na kufungua SokoSauti Creators.",
  "sent.3": "Ingia wakati wowote",
  "sent.3sub": "Kwa barua pepe hii au @jina lako, na nenosiri uliloweka sasa hivi.",
  back: "Rudi kuingia",
  "forgot.title": "Weka upya nenosiri lako.",
  "forgot.lede": "Weka barua pepe ya akaunti yako. Tutakutumia kiungo cha kuweka nenosiri jipya.",
  "forgot.cta": "Tuma kiungo",
  "forgot.busy": "Inatuma…",
  "forgot.fromUser":
    "Viungo vya kuweka upya huenda kwenye barua pepe ya akaunti yako, si kwa @{h}.",
  "forgot.brand":
    "Akaunti ya chapa? Nenosiri lako ni lile la SokoSauti. Liweke upya kwenye {site}.",
  "forgot.switch": "Umekumbuka? [Rudi kuingia]",
  "forgot.sent":
    "Ikiwa akaunti inatumia {email}, kiungo cha kuweka upya kiko njiani kutoka {sender}.",
  "forgot.s1": "Fungua barua pepe",
  "forgot.s1sub": "Inaweza kuchukua dakika moja. Angalia spam pia.",
  "forgot.s2": "Gusa kiungo uchague nenosiri jipya",
  "forgot.s2sub": "Angalau herufi {n}. Utabaki umeingia.",
  "reset.wait": "Inakagua kiungo chako…",
  "reset.title": "Weka nenosiri jipya.",
  "reset.lede": "Chagua ambalo hulitumii mahali pengine. Utabaki umeingia.",
  "reset.cta": "Hifadhi nenosiri jipya",
  "reset.busy": "Inahifadhi…",
  "reset.expired": "Kiungo hiki kimeisha muda.",
  "reset.expiredBody":
    "Viungo vya kuweka upya hufanya kazi mara moja na kwa muda mfupi. Omba kipya.",
  "reset.again": "Tuma kiungo kipya",
  "reset.done": "Nenosiri limesasishwa. Umeingia.",
  "check.tap": "Gusa kisanduku kuthibitisha kuwa wewe ni binadamu.",
  "check.wait": "Inakagua…",
  "check.failed.title": "Ukaguzi wa usalama haukukamilika.",
  "check.failed.body": "Kagua mtandao wako ujaribu tena.",
  "check.slow.title": "Ukaguzi wa usalama unachukua muda mrefu kuliko kawaida.",
  "check.slow.body": "Kagua mtandao wako ujaribu tena.",
  "check.blocked.title": "Ukaguzi wa usalama haukuweza kupakia.",
  "check.blocked.body":
    "Ikiwa unatumia kizuia matangazo au maudhui, kizime kwa ukurasa huu, kisha ujaribu tena.",
  "check.unsupported.title": "Kivinjari hiki hakiwezi kuendesha ukaguzi wa usalama.",
  "check.unsupported.body": "Kisasishe, au tumia kivinjari kingine.",
  "err.human.title": "Thibitisha kuwa wewe ni binadamu, kisha ujaribu tena.",
  "err.human.body": "Kisanduku kikitokea juu ya kitufe, kigonge kwanza.",
};

export const authCopy: {
  en: Record<AuthCopyKey, string>;
  sw: Partial<Record<AuthCopyKey, string>>;
} = { en, sw };

export type AuthCopyVars = Record<string, string | number>;

/** Fills `{name}` placeholders; an unknown or missing one is left as written (for `rich`). */
export function fill(text: string, vars?: AuthCopyVars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = vars[name];
    return v === undefined ? whole : String(v);
  });
}

/** The `{name}` placeholders a line expects, in order. */
export function placeholders(text: string): string[] {
  return Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]!);
}

/** The English line for `key`, with its placeholders filled. */
export function t(key: AuthCopyKey, vars?: AuthCopyVars): string {
  return fill(authCopy.en[key], vars);
}

/** The address auth emails come from (Supabase's sender, configured outside this repo). */
export const AUTH_SENDER = "no-reply@sokosauti.com";
/** Where brand accounts reset their password. */
export const BRAND_SITE = "sokosauti.com";
/** Help on the auth pages. */
export const HELP_EMAIL = "support@sokosauti.com";
