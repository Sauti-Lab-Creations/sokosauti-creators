export type UploadTrayProps = {
  open: boolean;
  /** The job to show first, or null for the list of every job. */
  jobId: string | null;
  onClose(): void;
};

// The upload tray (spec S15 and 5.8), filled in by the upload UI agent.
export function UploadTray(_props: UploadTrayProps) {
  return null;
}
