import type { Job } from "@/lib/upload/uploadMachine";

export type LiveCardProps = {
  /** The job that just went live (or live but not sent to the brand). */
  job: Job;
  /** Low device tier: a fade instead of the sheen and motion. */
  lowTier: boolean;
  /** The card left (after 5 s, a tap, or View). */
  onDone(): void;
};

// The Live card where the pill was (spec S16-b), filled in by the upload UI agent.
export function LiveCard(_props: LiveCardProps) {
  return null;
}
