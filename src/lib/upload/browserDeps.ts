// The upload manager's real dependencies: Supabase storage and auth, the server functions, photo
// compression, the network and the screen wake lock. Server functions are imported when first
// called, so tests can import the manager without them.
import { supabase } from "@/integrations/supabase/client";
import type { DeliverableBlock } from "@/components/create/types";
import { compressPhoto } from "@/lib/create/compressImage";
import { placeholderCover } from "@/lib/create/cover";
import type { DeliverableCheck } from "./deliver";
import type { UploadDeps, WakeLockEnv } from "./manager";
import { browserNetEnv } from "./netPolicy";
import { BUCKET, browserTransport } from "./transportXhr";

const BLOCKS: readonly DeliverableBlock[] = ["unfunded", "refunded", "released", "not_found"];

/** checkDeliverable's answer, read defensively: anything but a clear yes or no is an error. */
export function toDeliverableCheck(raw: unknown): DeliverableCheck {
  if (raw && typeof raw === "object") {
    const r = raw as { ok?: unknown; reason?: unknown; message?: unknown };
    if (r.ok === true) return { ok: true };
    if (r.ok === false && BLOCKS.includes(r.reason as DeliverableBlock)) {
      return {
        ok: false,
        reason: r.reason as DeliverableBlock,
        message: typeof r.message === "string" ? r.message : "",
      };
    }
  }
  throw new Error("Couldn't check the booking");
}

type CheckFn = (opts: { data: { bookingId: string } }) => Promise<unknown>;

/**
 * Asks the server whether the booking can take a delivery now (checkDeliverable, POST
 * `{ bookingId }`). Looked up on the module so this file builds before and after that server
 * function lands; until it exists, a delivery fails safe (nothing is uploaded).
 */
async function checkDeliverable(bookingId: string): Promise<DeliverableCheck> {
  const mod = await import("@/lib/collab.functions");
  const fn = (mod as { checkDeliverable?: CheckFn }).checkDeliverable;
  if (!fn) throw new Error("Couldn't check the booking");
  return toDeliverableCheck(await fn({ data: { bookingId } }));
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
      const { data } = await supabase.auth.getSession();
      return data.session?.user.id ?? null;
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
      const { data } = supabase.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN") cb();
      });
      return () => data.subscription.unsubscribe();
    },
  };
}
