// The four announcement scripts next to this file (blast-update, collab-payout-update-blast,
// creator-ratecard-blast, creator-update-blast) sent email through Lovable's connector gateway to
// the Gmail API, with LOVABLE_API_KEY. The gateway and the key end with the Lovable project, so
// each script stops at its first line until it is ported.
//
// Why they were not moved to the Resend API with the rest of the app's email:
//   - The sender changes. The gateway sent from the connected Gmail mailbox, and replies came back
//     to it. Resend sends only from a domain that is verified in its account, so a port needs a
//     From address and a Reply-To that the owner picks.
//   - Two of the scripts can save drafts in that mailbox (--draft). A sending API has no mailbox.
//   - They are bulk announcements. They carry no unsubscribe link and do not skip the addresses in
//     suppressed_emails. Sent through the account that carries booking and payout email, complaints
//     would hurt that email's delivery. A port should add both.
//   - A port should make the dry run the default and stay under the provider's rate limit.
//
// The email texts and the recipient queries in the four scripts are unchanged.
import { writeSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const NEEDS_PORTING = [
  "It sent email through Lovable's Gmail connector, which ends with the Lovable project.",
  "It needs porting to an email provider's API before it can send again (the app uses Resend).",
  "A port has to settle:",
  "  1. The sender. The connector sent from the connected Gmail mailbox, and replies came back to it.",
  "     A provider needs a From address on a verified domain, and a Reply-To.",
  "  2. Unsubscribe. This is a bulk announcement with no unsubscribe link, and it does not skip",
  "     the addresses in suppressed_emails.",
  "  3. A dry run as the default, and the provider's rate limit.",
  "The email text and the recipient query in the script are unchanged.",
  "See scripts/blast-needs-porting.mjs.",
].join("\n");

/** Says why the script is switched off and ends the process with exit code 1. */
export function stopUntilPorted(scriptUrl) {
  const name = path.basename(fileURLToPath(scriptUrl));
  try {
    // One synchronous write, so the whole message is out before the process ends.
    writeSync(2, `${name} is switched off. Nothing was sent.\n${NEEDS_PORTING}\n`);
  } finally {
    // Also when the message could not be written: the script must not go on.
    process.exit(1);
  }
}
