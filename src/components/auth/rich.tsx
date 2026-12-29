import { Fragment, type ReactNode } from "react";

/**
 * Draws a copy line (./copy.ts): `{name}` becomes `nodes[name]` (a bold address, a handle) and
 * `[words]` becomes `link(words)` (a button or link inside the sentence). Anything else is text.
 */
export function rich(
  text: string,
  nodes: Record<string, ReactNode> = {},
  link?: (words: string) => ReactNode,
): ReactNode {
  return text.split(/(\{\w+\}|\[[^\]]+\])/g).map((part, i) => {
    const slot = /^\{(\w+)\}$/.exec(part);
    if (slot) return <Fragment key={i}>{slot[1]! in nodes ? nodes[slot[1]!] : part}</Fragment>;
    const words = /^\[([^\]]+)\]$/.exec(part);
    if (words) return <Fragment key={i}>{link ? link(words[1]!) : words[1]}</Fragment>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** A copy line with its link marks dropped, for an accessible name or a plain sentence. */
export function plain(text: string): string {
  return text.replace(/\[([^\]]+)\]/g, "$1");
}
