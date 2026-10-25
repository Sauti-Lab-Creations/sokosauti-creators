// Runs fixtures through the same pipeline the page uses:
// relay JSON → asBookings → mergeEscrowState → collabStage.
import { asBookings, mergeEscrowState } from "../../../src/lib/collab/model";
import {
  collabStage,
  escrowRowFor,
  type AcctState,
  type CollabItem,
} from "../../../src/lib/collab/stage";
import { NOW, escrowState, relayList, stateMap, type Delivery } from "./collab";

export function itemFor(
  row: Record<string, unknown>,
  deliveries: Delivery[] = [],
  o: { acct?: AcctState; now?: number } = {},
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
      now: o.now ?? NOW,
    }),
  };
}
