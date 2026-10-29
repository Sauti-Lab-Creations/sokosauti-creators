import type { Job } from "@/lib/upload/uploadMachine";

export type PostingRowProps = {
  /** The job the row speaks for (home's top slot shows the first pending one). */
  job: Job;
  /** Tap: opens the upload tray for this job. */
  onOpen(jobId: string): void;
};

// The home posting row (spec S13, S16-a), filled in by the upload UI agent.
export function PostingRow(_props: PostingRowProps) {
  return null;
}
