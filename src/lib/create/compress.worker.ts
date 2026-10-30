// The photo worker (spec 5.3): decodes, crops, turns, scales, applies the post's look (create-v3
// 5.10) and encodes JPEGs off the main thread, one job per message, so the composer stays smooth
// while ten photos are prepared. With BAKE_CTX_FILTER on, its canvas is probed once for
// `ctx.filter`; off (as it ships), or without it, the look runs on the CPU (filterCpu.ts). Loaded by
// compressImage.ts; a phone without OffscreenCanvas here gets `unsupported` and the main thread
// does the work instead. Before its first job it checks its canvas draws true colours (create-v3
// 2.5): one that fails answers `unsupported` too, before any photo is shown.
import { runImageJob, selfTest, type ImageJob, type WorkerReply } from "./compressImage";

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; job: ImageJob }>) => void) | null;
  postMessage(reply: WorkerReply): void;
};

/** The self-test, once per worker. */
let healthy: Promise<boolean> | null = null;

scope.onmessage = async (e) => {
  const { id, job } = e.data;
  if (typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") {
    scope.postMessage({ id, ok: false, unsupported: true });
    return;
  }
  healthy ??= selfTest().catch(() => false);
  if (!(await healthy)) {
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
