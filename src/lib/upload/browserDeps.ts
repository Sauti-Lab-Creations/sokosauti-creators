// The upload manager's real dependencies: Supabase storage and auth, the server functions, photo
// compression, the network and the screen wake lock. Server functions are imported when first
// called, so tests can import the manager without them.
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { compressPhoto } from "@/lib/create/compressImage";
import type { DeliverableType } from "@/components/create/types";
import { placeholderCover } from "@/lib/create/cover";
import { removeEdit, trimToFile } from "@/lib/create/videoEdit";
import type { DeliverableCheck } from "./deliver";
import type { UploadDeps, WakeLockEnv } from "./manager";
import { browserNetEnv } from "./netPolicy";
import { BUCKET, browserTransport } from "./transportXhr";

/**
 * Asks the server whether the booking can take a delivery now (checkDeliverable, POST
 * `{ bookingId, contentType? }`; with the format, a full one is refused too). A definite no is an
 * answer; a relay or network failure throws, and the job classifies it like any other error, so
 * nothing is uploaded either way.
 */
async function checkDeliverable(
  bookingId: string,
  contentType?: DeliverableType | null,
): Promise<DeliverableCheck> {
  const { checkDeliverable: check } = await import("@/lib/collab.functions");
  return await check({ data: { bookingId, ...(contentType ? { contentType } : {}) } });
}

/** A small authenticated GET: resolves when the server answered at all, rejects when it didn't. */
async function probe(): Promise<void> {
  const url: string = import.meta.env.VITE_SUPABASE_URL ?? "";
  const key: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
  if (!url) throw new Error("No server");
  const { data } = await supabase.auth.getSession();
  await fetch(`${url}/auth/v1/user`, {
    cache: "no-store",
    headers: {
      apikey: key,
      authorization: `Bearer ${data.session?.access_token ?? key}`,
    },
  });
}

function wakeLockEnv(): WakeLockEnv | null {
  const nav = navigator as Navigator & {
    wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> };
  };
  if (!nav.wakeLock) return null;
  return {
    request: () => nav.wakeLock!.request("screen").catch(() => null),
    visible: () => document.visibilityState === "visible",
    onVisibilityChange(cb) {
      document.addEventListener("visibilitychange", cb);
      return () => document.removeEventListener("visibilitychange", cb);
    },
  };
}

function storage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      const e = new Error("Aborted");
      e.name = "AbortError";
      reject(e);
    };
    if (signal.aborted) return abort();
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** The manager's dependencies in the browser. */
export function browserUploadDeps(): UploadDeps {
  return {
    async userId() {
      const { data, error } = await supabase.auth.getSession();
      if (data.session) return data.session.user.id;
      // The expired token's refresh got no answer (offline, a link that isn't working yet, a 5xx):
      // the session can't be read, which is not a sign-out. The step waits like any request that
      // got no answer.
      if (isAuthRetryableFetchError(error)) {
        throw Object.assign(new Error("Network error: the session couldn't be refreshed"), {
          name: "NetworkError",
        });
      }
      return null;
    },
    transport: browserTransport(),
    checkDeliverable,
    async validate(path) {
      const { validateUploadedMedia } = await import("@/lib/mediaValidation.functions");
      return await validateUploadedMedia({ data: { path } });
    },
    async createPost(input) {
      const { createPost } = await import("@/lib/posts.functions");
      return await createPost({ data: input });
    },
    async findPost(postId) {
      const { getPostById } = await import("@/lib/posts.functions");
      const post = await getPostById({ data: { id: postId } });
      return post ? { title: post.title, caption: post.caption } : null;
    },
    async publishDeliverable(payload) {
      const { publishDeliverable } = await import("@/lib/collab.functions");
      return await publishDeliverable({ data: payload });
    },
    publicUrl: (path) => supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
    async remove(paths) {
      await supabase.storage.from(BUCKET).remove(paths);
    },
    compressPhoto,
    placeholderCover,
    editVideo: (input) => trimToFile(input),
    dropEdit: removeEdit,
    net: browserNetEnv(probe),
    clock: {
      now: () => Date.now(),
      sleep,
      later(fn, ms) {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      },
    },
    storage: storage(),
    wakeLock: wakeLockEnv(),
    urls: {
      create: (blob) => URL.createObjectURL(blob),
      revoke: (url) => URL.revokeObjectURL(url),
    },
    random: () => Math.random().toString(36).slice(2, 7).padEnd(5, "0"),
    onSignedIn(cb) {
      // A refreshed token counts too: after a refresh that failed offline, the session comes back
      // with TOKEN_REFRESHED rather than SIGNED_IN.
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if ((event === "SIGNED_IN" || event === "TOKEN_REFRESHED") && session) {
          cb(session.user.id);
        }
      });
      return () => data.subscription.unsubscribe();
    },
    onSignedOut(cb) {
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_OUT") cb();
      });
      return () => data.subscription.unsubscribe();
    },
  };
}
