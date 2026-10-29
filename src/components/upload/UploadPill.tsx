export type UploadPillProps = {
  /** Tap: opens the upload tray for the job the pill shows. */
  onOpen(jobId: string): void;
};

// The floating upload pill (spec S14, S16-b), filled in by the upload UI agent.
export function UploadPill(_props: UploadPillProps) {
  return null;
}
