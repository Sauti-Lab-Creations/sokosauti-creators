// Honest progress for the background normaliser (create-v3 section 4, item 4). One attempt is four
// stages on one 0 to 100 scale: the download (0 to 30, read against the source's Content-Length),
// loading the ffmpeg core (30 to 35), the encode (35 to 95, from ffmpeg's own progress) and the
// upload (95 to 100). A stage without a measure draws an indeterminate bar at the stage's start, so
// the number never sits at "0 %" while work happens.

export type NormStage = "download" | "core" | "encode" | "upload";

const RANGE: Record<NormStage, readonly [number, number]> = {
  download: [0, 30],
  core: [30, 35],
  encode: [35, 95],
  upload: [95, 100],
};

export type NormProgress = {
  stage: NormStage;
  /** The whole percent to show, or null while there is nothing honest to say (never 0). */
  pct: number | null;
  /** This stage has no measure: the bar is drawn indeterminate. */
  indeterminate: boolean;
};

/** Where an attempt is, from its stage and the share of that stage done (null: no measure). */
export function normProgress(stage: NormStage, fraction: number | null): NormProgress {
  const [lo, hi] = RANGE[stage];
  const known = fraction !== null && Number.isFinite(fraction);
  const share = known ? Math.max(0, Math.min(1, fraction)) : 0;
  const pct = Math.floor(lo + (hi - lo) * share);
  return { stage, pct: pct >= 1 ? pct : null, indeterminate: !known };
}

/** Whether two readings draw the same row (the store notifies only on a change). */
export function sameProgress(a: NormProgress, b: NormProgress): boolean {
  return a.stage === b.stage && a.pct === b.pct && a.indeterminate === b.indeterminate;
}

/** A response's Content-Length in bytes, or null when it is missing or not a number. */
export function contentLength(headers: Headers): number | null {
  const raw = headers.get("content-length");
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function isAbort(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: unknown }).name === "AbortError";
}

/**
 * The source's size from a HEAD request, before anything is downloaded (4 item 2). Null when the
 * server doesn't say or the request fails: the caller then skips quietly, never counting a failure.
 * A stop (`signal`) still rejects with its AbortError.
 */
export async function headSize(
  url: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<number | null> {
  try {
    const resp = await fetchImpl(url, { method: "HEAD", signal });
    return resp.ok ? contentLength(resp.headers) : null;
  } catch (e) {
    if (isAbort(e)) throw e;
    return null;
  }
}

/**
 * Reads a download, reporting the share read against its Content-Length (null without one). The
 * size cap is checked from the header before reading and again as bytes arrive: past `cap` the
 * body is cancelled and the answer is `{ tooBig }` with the size known so far.
 */
export async function readBody(
  resp: Response,
  cap: number,
  onFraction: (fraction: number | null) => void,
): Promise<{ blob: Blob } | { tooBig: number }> {
  const length = contentLength(resp.headers);
  const type = resp.headers.get("content-type") ?? "";
  if (length !== null && length > cap) {
    await resp.body?.cancel().catch(() => {});
    return { tooBig: length };
  }
  if (!resp.body) {
    onFraction(null);
    const blob = await resp.blob();
    return blob.size > cap ? { tooBig: blob.size } : { blob };
  }
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  onFraction(length ? 0 : null);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    if (got > cap) {
      await reader.cancel().catch(() => {});
      return { tooBig: Math.max(got, length ?? 0) };
    }
    onFraction(length ? got / length : null);
  }
  return { blob: new Blob(chunks as BlobPart[], type ? { type } : undefined) };
}
