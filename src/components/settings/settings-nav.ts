// The settings page's section list, the jump to a section and the section in view.
// Kept out of the component module so that module exports only components (fast refresh).

export const SETTINGS_SECTIONS = [
  { id: "profile", label: "Profile" },
  { id: "social", label: "Social" },
  { id: "premium", label: "Premium" },
  { id: "alerts", label: "Alerts" },
  { id: "security", label: "Security" },
  { id: "account", label: "Account" },
] as const;

/** Scrolls to a section and moves focus into it, so the next Tab starts inside that section. */
export function scrollToSettingsSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  el.focus({ preventScroll: true });
}

/**
 * The section the reader is in: the last one whose top has passed the upper part
 * of the screen. At the very bottom of the page it is the last section, because
 * a short final card can never reach the upper part of a tall screen.
 */
export function currentSettingsSection(): string {
  const ids = SETTINGS_SECTIONS.map((s) => s.id);
  const doc = document.documentElement;
  const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= doc.scrollHeight - 8;
  if (atEnd) return ids[ids.length - 1];
  const line = window.innerHeight * 0.35;
  let current: string = ids[0];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el && el.getBoundingClientRect().top <= line) current = id;
  }
  return current;
}
