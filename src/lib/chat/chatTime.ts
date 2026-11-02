// Chat's times (creators-social SPEC §5.2 and §5.4): short, day-first, never US. A row says "now",
// "4m", "1h", "Yesterday", a weekday within the week ("Mon"), then "28 Oct", and "28 Oct 2025" in
// another year. A thread's day line says "Today", "Yesterday" or "Sat 31 Oct"; a run of bubbles
// ends with its clock time ("16:02"). The app shows English; `sw` holds the Swahili drafts
// (SPEC §5.5's `time.*` and `day.*` keys live here, with the dates they format).

export type ChatLang = "en" | "sw";

const WEEKDAY: Record<ChatLang, string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  sw: ["Jumapili", "Jumatatu", "Jumanne", "Jumatano", "Alhamisi", "Ijumaa", "Jumamosi"],
};
const MONTH: Record<ChatLang, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  sw: ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ago", "Sep", "Okt", "Nov", "Des"],
};
const WORDS: Record<
  ChatLang,
  { now: string; m: string; h: string; yesterday: string; today: string }
> = {
  en: { now: "now", m: "{n}m", h: "{n}h", yesterday: "Yesterday", today: "Today" },
  sw: { now: "sasa", m: "dk {n}", h: "saa {n}", yesterday: "Jana", today: "Leo" },
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Whole calendar days from `a` to `b` in local time (0 = the same day). */
function calendarDays(a: Date, b: Date): number {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((start(b) - start(a)) / (24 * HOUR));
}

const dayMonth = (d: Date, lang: ChatLang) => `${d.getDate()} ${MONTH[lang][d.getMonth()]}`;

/** A row's time: now, 4m, 1h, Yesterday, Mon, 28 Oct, 28 Oct 2025. */
export function shortChatTime(
  at: string | Date,
  now: Date = new Date(),
  lang: ChatLang = "en",
): string {
  const d = new Date(at);
  const words = WORDS[lang];
  const ago = now.getTime() - d.getTime();
  if (Number.isNaN(ago)) return "";
  if (ago < MINUTE) return words.now;
  if (ago < HOUR) return words.m.replace("{n}", String(Math.floor(ago / MINUTE)));
  if (ago < 24 * HOUR) return words.h.replace("{n}", String(Math.floor(ago / HOUR)));
  const days = calendarDays(d, now);
  if (days <= 1) return words.yesterday;
  if (days < 7) return WEEKDAY[lang][d.getDay()]!;
  if (d.getFullYear() === now.getFullYear()) return dayMonth(d, lang);
  return `${dayMonth(d, lang)} ${d.getFullYear()}`;
}

/**
 * How long a story has left (your own story's "2h · 22h left"): hours from an hour, counted up
 * (a part hour counts), so with `shortChatTime`'s whole hours ago the two always add up to the
 * story's 24 hours; at most 23h (its first hour reads "30m · 23h left", not 24h); under an hour,
 * minutes (at least 1).
 */
export function timeLeft(
  until: string | Date,
  now: Date = new Date(),
  lang: ChatLang = "en",
): string {
  const left = new Date(until).getTime() - now.getTime();
  if (Number.isNaN(left)) return "";
  const words = WORDS[lang];
  if (left >= HOUR) return words.h.replace("{n}", String(Math.min(23, Math.ceil(left / HOUR))));
  return words.m.replace("{n}", String(Math.max(1, Math.ceil(left / MINUTE))));
}

/** A thread's day line: Today, Yesterday, Sat 31 Oct (and the year when it isn't this one). */
export function chatDay(at: string | Date, now: Date = new Date(), lang: ChatLang = "en"): string {
  const d = new Date(at);
  const days = calendarDays(d, now);
  if (days === 0) return WORDS[lang].today;
  if (days === 1) return WORDS[lang].yesterday;
  const day = `${WEEKDAY[lang][d.getDay()]} ${dayMonth(d, lang)}`;
  return d.getFullYear() === now.getFullYear() ? day : `${day} ${d.getFullYear()}`;
}

/** A run's clock time, 24-hour: "16:02". */
export function clockTime(at: string | Date): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** How long ago, in words, for spoken names: "1 minute", "30 minutes", "2 hours", "3 days". */
export function agoWords(at: string | Date, now: Date = new Date(), lang: ChatLang = "en"): string {
  const ago = Math.max(0, now.getTime() - new Date(at).getTime());
  const unit = (n: number, one: string, many: string) =>
    lang === "sw" ? `${many} ${n}` : n === 1 ? `1 ${one}` : `${n} ${many}`;
  if (ago < HOUR) {
    const n = Math.max(1, Math.floor(ago / MINUTE));
    return lang === "sw" ? unit(n, "", "dakika") : unit(n, "minute", "minutes");
  }
  if (ago < 24 * HOUR) {
    const n = Math.floor(ago / HOUR);
    return lang === "sw" ? unit(n, "", "saa") : unit(n, "hour", "hours");
  }
  const n = Math.floor(ago / (24 * HOUR));
  return lang === "sw" ? unit(n, "", "siku") : unit(n, "day", "days");
}

/** The same calendar day, in local time. */
export const sameDay = (a: string | Date, b: string | Date) =>
  calendarDays(new Date(a), new Date(b)) === 0;
