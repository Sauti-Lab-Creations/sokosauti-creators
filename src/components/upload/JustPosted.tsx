import type { Job } from "@/lib/upload/uploadMachine";

export type JustPostedProps = {
  /** The post that just went live (sessionStorage `sokosauti.create.justPosted`). */
  postId: string;
  /** Its job while the local media is still held, for the instant local card; else null. */
  job: Job | null;
  /** It scrolled above the top, timed out (15 minutes), or was replaced: the slot empties. */
  onGone(): void;
};

// The JustPosted block on home (spec S16-a), filled in by the upload UI agent.
export function JustPosted(_props: JustPostedProps) {
  return null;
}
