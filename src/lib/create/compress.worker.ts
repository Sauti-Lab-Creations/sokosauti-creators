// The photo worker (spec 5.3): decodes, crops, scales and encodes JPEGs off the main thread, one job
// per message, so the composer stays smooth while ten photos are prepared. Loaded by
// compressImage.ts; a phone without OffscreenCanvas here gets `unsupported` and the main thread
// does the work instead.
import { runImageJob, type ImageJob, type WorkerReply } from "./compressImage";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; job: ImageJob }>) => void) | null;
  postMessage(reply: WorkerReply): void;
};

scope.onmessage = (e) => {
  const { id, job } = e.data;
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") {
    scope.postMessage({ id, ok: false, unsupported: true });
    return;
  }
  runImageJob(job).then(
    (r) => scope.postMessage({ id, ok: true, ...r }),
    (err: unknown) => {
      const e = err as { name?: unknown; message?: unknown } | null;
      scope.postMessage({
        id,
        ok: false,
        name: typeof e?.name === "string" ? e.name : undefined,
        message: typeof e?.message === "string" ? e.message : String(err),
      });
    },
  );
};
