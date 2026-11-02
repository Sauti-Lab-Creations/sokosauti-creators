// What a full-screen layer over the Chat page (the story viewer, Add to your story, a sheet) does to
// the page under it, and how it speaks after it has gone.

/**
 * Makes every other child of `<body>` inert while `root` (a portal on body) is the top layer, so
 * a screen reader's swipe, Tab and taps stay in it; ReportSheet does the same. Returns the undo,
 * which releases only what it made inert (a layer under this one keeps its own). Call the undo
 * before giving focus back to the page, or the focus can't land.
 */
export function inertOthers(root: Element | null): () => void {
  if (typeof document === "undefined" || !root) return () => {};
  const made: Element[] = [];
  for (const el of Array.from(document.body.children)) {
    if (el !== root && !el.hasAttribute("inert")) {
      el.setAttribute("inert", "");
      made.push(el);
    }
  }
  return () => {
    for (const el of made) el.removeAttribute("inert");
  };
}

/**
 * A polite line that outlives the layer that said it (the viewer's "Story deleted." after it closed
 * on your last story): one live region on `<body>`, made once, filled a moment later so a reader
 * hears it after the focus has moved back to the page.
 */
export function announce(text: string) {
  if (typeof document === "undefined" || !text) return;
  let el = document.querySelector<HTMLElement>("[data-chat-announcer]");
  if (!el) {
    el = document.createElement("p");
    el.setAttribute("data-chat-announcer", "");
    el.setAttribute("aria-live", "polite");
    el.className = "sr-only";
    document.body.appendChild(el);
  }
  const region = el;
  region.textContent = "";
  window.setTimeout(() => {
    region.textContent = text;
  }, 150);
}
