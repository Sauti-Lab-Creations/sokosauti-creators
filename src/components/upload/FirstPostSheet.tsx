import type { Job } from "@/lib/upload/uploadMachine";

export type FirstPostSheetProps = {
  open: boolean;
  /** The creator's first post, for its thumbnail. */
  job: Job | null;
  /** The creator's handle, for the share link `https://creators.sokosauti.com/c/{handle}`. */
  handle: string | null;
  onClose(): void;
};

// The first-post sheet (spec S16-c), filled in by the upload UI agent.
export function FirstPostSheet(_props: FirstPostSheetProps) {
  return null;
}
