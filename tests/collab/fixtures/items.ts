// Runs fixtures through the same pipeline the page uses:
// relay JSON → asBookings → mergeEscrowState → collabStage.
import { asBookings, mergeEscrowState } from "../../../src/lib/collab/model";
import {
  collabStage,
  escrowRowFor,
  type AcctState,
  type CollabItem,
  type LinkProgress,
} from "../../../src/lib/collab/stage";
import { NOW, escrowState, relayList, stateMap, type Delivery } from "./collab";

export function itemFor(
  row: Record<string, unknown>,
  deliveries: Delivery[] = [],
  o: { acct?: AcctState; links?: LinkProgress | null; now?: number } = {},
): CollabItem {
  const s = deliveries.length ? escrowState(String(row.id), deliveries) : null;
  const map = s ? stateMap(s) : new Map();
  const [b] = mergeEscrowState(asBookings(relayList(row)), map);
  const row2 = escrowRowFor(b!, map);
  return {
    b: b!,
    s: row2,
    stage: collabStage(b!, {
      s: row2,
      acct: o.acct ?? "present",
      links: o.links ?? null,
      now: o.now ?? NOW,
    }),
  };
}

export const progress = (
  required: number,
  submitted: number,
  platform = "story",
): LinkProgress => ({
  required,
  submitted,
  remaining: Math.max(0, required - submitted),
  platforms: [{ platform, required, submitted }],
});
