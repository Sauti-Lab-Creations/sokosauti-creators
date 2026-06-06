// Lightweight content moderation: blocks sexual / NSFW content across the platform.
// Used both client-side (instant feedback) and server-side (authoritative gate).

const PATTERNS: RegExp[] = [
  // Explicit acts & anatomy
  /\b(porn|pornography|pornhub|xxx|xvideos|onlyfans|of\s?leaks)\b/i,
  /\b(sex|sexual|sexting|sext|nudes?|nudity|naked|topless|bottomless)\b/i,
  /\b(nsfw|18\+|adult\s?(only|content|film|video))\b/i,
  /\b(erotic|erotica|fetish|kink|kinky|bdsm|hentai|camgirl|camboy|escort)\b/i,
  /\b(masturbat\w*|orgasm|cum(shot|ming)?|jerk\s?off|handjob|blowjob|deepthroat)\b/i,
  /\b(anal|vaginal|oral\s?sex|threesome|gangbang|orgy|incest|rape|molest\w*)\b/i,
  /\b(boobs?|tits|titties|nipples?|areola|cleavage|booty\s?call)\b/i,
  /\b(pussy|vagina|clitoris|clit|cunt|labia)\b/i,
  /\b(dick|cock|penis|balls\s?deep|scrotum|erection|boner)\b/i,
  /\b(milf|dilf|gilf|stepmom|stepsis|stepbro|stepdad)\b/i,
  /\b(hookup|hook\s?up|sugar\s?(daddy|mommy|baby)|f(uc)?k\s?buddy)\b/i,
  /\b(child\s?porn|cp|loli|shota|underage)\b/i,
];

export type ModerationResult = { ok: true } | { ok: false; reason: string };

export function moderateText(...parts: (string | null | undefined)[]): ModerationResult {
  const text = parts.filter(Boolean).join(" \n ");
  if (!text.trim()) return { ok: true };
  for (const re of PATTERNS) {
    if (re.test(text)) {
      return {
        ok: false,
        reason:
          "Sexual or adult content isn't allowed on SokoSauti Creators. Please revise your post.",
      };
    }
  }
  return { ok: true };
}
