// Sending one file to storage (spec 5.4). P1 uses an XHR PUT to a signed upload URL, the same
// request supabase-js `uploadToSignedUrl` makes, because only XHR reports upload progress. If
// day-1 check D2 fails (no progress events, or the stored type differs from the Blob part's), set
// XHR_UPLOADS to false: uploads then go through `supabase.storage.upload()` and the row and pill
// show "Posting…" with no percentage.
import { supabase } from "@/integrations/supabase/client";

export const BUCKET = "creator-media";

/** Day-1 check D2 passed: XHR reports upload progress and stores the Blob part's type. */
export const XHR_UPLOADS = true;

/** One file to send. */
export type PutRequest = {
  path: string;
  blob: Blob;
  /** The sniffed type: the stored Content-Type, which validateUploadedMedia checks. */
  contentType: string;
  signal: AbortSignal;
  /** Bytes of this file sent so far, or null when the transport can't tell. */
  onProgress(loaded: number | null): void;
};

/** Sends files to storage. Rejects with a TransportError, a NetworkError or an AbortError. */
export interface Transport {
  put(req: PutRequest): Promise<void>;
}

/** Storage refused the file. `status` is storage's own code when the body has one (413, 403). */
export class TransportError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "TransportError";
    this.status = status;
  }
}

/** Storage answers errors as JSON `{statusCode, error, message}`, often under HTTP 400. */
export function storageError(httpStatus: number, body: string): TransportError {
  let status = httpStatus;
  let message = `Upload failed (${httpStatus})`;
  try {
    const parsed = JSON.parse(body) as { statusCode?: unknown; message?: unknown; error?: unknown };
    const code = Number(parsed.statusCode);
    if (Number.isInteger(code) && code > 0) status = code;
    if (typeof parsed.message === "string" && parsed.message) message = parsed.message;
    else if (typeof parsed.error === "string" && parsed.error) message = parsed.error;
  } catch {
    // Not JSON: keep the HTTP status.
  }
  return new TransportError(status, message);
}

function named(name: string, message: string): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

/** What the XHR transport needs: a signed URL per path and the request headers. */
export type XhrEnv = {
  signedUploadUrl(path: string): Promise<string>;
  headers(): Promise<Record<string, string>>;
  createXhr?: () => XMLHttpRequest;
};

/**
 * PUTs a file to a signed upload URL as `uploadToSignedUrl` does: multipart with `cacheControl`
 * and the file as an unnamed Blob part of the sniffed type, `x-upsert: false`, and progress from
 * `xhr.upload.onprogress`.
 */
export function xhrTransport(env: XhrEnv): Transport {
  return {
    async put(req) {
      if (req.signal.aborted) throw named("AbortError", "Aborted");
      const url = await env.signedUploadUrl(req.path);
      const headers = await env.headers();
      const body = new FormData();
      body.append("cacheControl", "3600");
      body.append("", new Blob([req.blob], { type: req.contentType }));
      await new Promise<void>((resolve, reject) => {
        const xhr = env.createXhr ? env.createXhr() : new XMLHttpRequest();
        const onAbort = () => xhr.abort();
        const done = (err?: Error) => {
          req.signal.removeEventListener("abort", onAbort);
          if (err) reject(err);
          else resolve();
        };
        xhr.open("PUT", url);
        for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        xhr.setRequestHeader("x-upsert", "false");
        xhr.upload.onprogress = (e) => {
          req.onProgress(e.lengthComputable ? Math.min(e.loaded, req.blob.size) : null);
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) done();
          else done(storageError(xhr.status, String(xhr.responseText ?? "")));
        };
        xhr.onerror = () => done(named("NetworkError", "Network error"));
        xhr.ontimeout = () => done(named("TimeoutError", "Upload timed out"));
        xhr.onabort = () => done(named("AbortError", "Aborted"));
        req.signal.addEventListener("abort", onAbort);
        // An abort during the URL or header round trip fired before the listener was added: the
        // file is never sent (Stop posting, or Wi-Fi only switched on, in that window).
        if (req.signal.aborted) {
          done(named("AbortError", "Aborted"));
          return;
        }
        xhr.send(body);
      });
    },
  };
}

/** The D2 fallback: supabase-js upload, with no progress (the ring is indeterminate). */
export function sdkTransport(): Transport {
  return {
    async put(req) {
      if (req.signal.aborted) throw named("AbortError", "Aborted");
      req.onProgress(null);
      const { error } = await supabase.storage.from(BUCKET).upload(req.path, req.blob, {
        cacheControl: "3600",
        contentType: req.contentType,
        upsert: false,
      });
      if (error) throw error;
    },
  };
}

/** The transport the app uses: XHR with real progress, or the SDK when D2 failed. */
export function browserTransport(): Transport {
  if (!XHR_UPLOADS) return sdkTransport();
  return xhrTransport({
    async signedUploadUrl(path) {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw error ?? new Error("No upload URL");
      return data.signedUrl;
    },
    async headers(): Promise<Record<string, string>> {
      // The headers supabase-js sends with every storage call.
      const key: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token ?? key;
      return key ? { apikey: key, authorization: `Bearer ${token}` } : {};
    },
  });
}
