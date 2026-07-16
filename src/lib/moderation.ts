// Lightweight content moderation used on both client (fast feedback) and
// server (authoritative gate). Two concerns:
//   1. Sexual / NSFW terms — silently scrubbed so the post still ships.
//   2. Links / URLs in captions and comments — hard rejected as spam.

const SEXUAL_PATTERNS: RegExp[] = [
  /\b(porn|pornography|pornhub|xxx|xvideos|onlyfans|of\s?leaks)\b/gi,
  /\b(sex|sexual|sexting|sext|nudes?|nudity|naked|topless|bottomless)\b/gi,
  /\b(nsfw|18\+|adult\s?(only|content|film|video))\b/gi,
  /\b(erotic|erotica|fetish|kink|kinky|bdsm|hentai|camgirl|camboy|escort)\b/gi,
  /\b(masturbat\w*|orgasm|cum(shot|ming)?|jerk\s?off|handjob|blowjob|deepthroat)\b/gi,
  /\b(anal|vaginal|oral\s?sex|threesome|gangbang|orgy|incest|rape|molest\w*)\b/gi,
  /\b(boobs?|tits|titties|nipples?|areola|cleavage|booty\s?call)\b/gi,
  /\b(pussy|vagina|clitoris|clit|cunt|labia)\b/gi,
  /\b(dick|cock|penis|balls\s?deep|scrotum|erection|boner)\b/gi,
  /\b(milf|dilf|gilf|stepmom|stepsis|stepbro|stepdad)\b/gi,
  /\b(hookup|hook\s?up|sugar\s?(daddy|mommy|baby)|f(uc)?k\s?buddy)\b/gi,
  /\b(child\s?porn|cp|loli|shota|underage)\b/gi,
];

// Links: bare domains, http(s)://, www., and common obfuscations
// ("dot", "[dot]", "(dot)"). We're intentionally aggressive here — captions
// and comments have no legitimate need for outbound links on SokoSauti.
const LINK_PATTERNS: RegExp[] = [
  /\bhttps?:\/\/\S+/i,
  /\bwww\.\S+/i,
  /\b[a-z0-9-]+\.(com|net|org|io|co|ke|tv|me|app|dev|xyz|shop|store|link|bio|info|biz|us|uk|ug|tz|za|ng|gh)(\/\S*)?\b/i,
  /\b[a-z0-9-]+\s?(?:\[|\()?dot(?:\]|\))?\s?[a-z]{2,10}\b/i, // "example dot com"
  /\bt\.me\/\S+/i,
  /\bbit\.ly\/\S+/i,
  /@[a-z0-9._]+\s?(?:on|via)?\s?(?:ig|tiktok|whatsapp|telegram|snap|x|twitter)\b/i,
];

export type ModerationResult = { ok: true } | { ok: false; reason: string };

/**
 * Legacy full-gate check. Left in place for callers that still block on
 * matches, but new code should prefer `sanitizeText` (silent scrub) plus
 * `containsLink` (hard reject).
 */
export function moderateText(...parts: (string | null | undefined)[]): ModerationResult {
  const text = parts.filter(Boolean).join(" \n ");
  if (!text.trim()) return { ok: true };
  if (containsLink(text)) {
    return {
      ok: false,
      reason: "Links aren't allowed in captions or comments. Please remove URLs.",
    };
  }
  return { ok: true };
}

/**
 * Replace sexual / adult terms with `***` so the surrounding post still
 * ships. Deliberately silent — the moderation runs in the background and the
 * user doesn't get a rejection screen for a word choice.
 */
export function sanitizeText(input: string | null | undefined): string {
  if (!input) return input ?? "";
  let out = input;
  for (const re of SEXUAL_PATTERNS) {
    out = out.replace(re, (m) => "*".repeat(Math.max(3, m.length)));
  }
  return out;
}

/** Detects URLs, bare domains, and obfuscated links (e.g. "example dot com"). */
export function containsLink(input: string | null | undefined): boolean {
  if (!input) return false;
  return LINK_PATTERNS.some((re) => re.test(input));
}
