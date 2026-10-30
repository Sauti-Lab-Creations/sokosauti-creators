// Hooks the upload feedback shares (spec S13 to S16, 5.11): the device tier, mount timing, the
// progress announcements, the page's visibility and connection, the one upload tray, and what
// happens app-wide when a job goes live or fails (fresh queries, haptics).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getCreateMe } from "@/components/create/createStore";
import { useSession } from "@/hooks/use-session";
import { haptic } from "@/lib/android/haptics";
import { pctOf } from "@/lib/upload/labels";
import { liveQueryKeys, uploadActions } from "@/lib/upload/manager";
import { connection, readConnection } from "@/lib/upload/netPolicy";
import type { Job } from "@/lib/upload/uploadMachine";
import { announcement, type Announced } from "./uploadUi";

/** Low tier (2 GB or less, Save-Data, reduced motion): fades instead of motion (2.5). */
export { useLowTier } from "@/components/create/shellUi";

/** False on the first paint, true from the next frame: lets a mount transition run. */
export function useEntered(): boolean {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, []);
  return entered;
}

/**
 * What a job's status region says (2.5): every 25% while posting, and once when it waits, fails or
 * goes live. Quiet while `enabled` is false (the row scrolled away, the pill hidden).
 */
export function useAnnouncer(job: Job | null, enabled: boolean): string {
  const [text, setText] = useState("");
  const prev = useRef<(Announced & { id: string }) | null>(null);
  useEffect(() => {
    if (!job) {
      prev.current = null;
      return;
    }
    const last = prev.current?.id === job.id ? prev.current : null;
    const said = enabled ? announcement(last, job) : null;
    prev.current = { id: job.id, pct: pctOf(job), status: job.status };
    if (said) setText(said);
  }, [job, enabled]);
  return text;
}

function subscribeVisibility(cb: () => void): () => void {
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
}

/** Whether the app is on screen. */
export function usePageVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === "visible",
    () => true,
  );
}

function subscribeConnection(cb: () => void): () => void {
  const c = connection();
  c?.addEventListener("change", cb);
  return () => c?.removeEventListener("change", cb);
}

/** `navigator.connection.type` ("cellular", "wifi", ...), or undefined where Chrome doesn't say. */
export function useConnectionType(): string | undefined {
  return useSyncExternalStore(
    subscribeConnection,
    () => readConnection().type,
    () => undefined,
  );
}

// ---- The upload tray (S15) ----
// One tray for the app, mounted by AppShell: the posting row on home and the floating pill both
// open it, so two sheets never compete for the same history entry.

let trayJob: string | null = null;
const trayListeners = new Set<() => void>();

function setTray(next: string | null) {
  if (next === trayJob) return;
  trayJob = next;
  trayListeners.forEach((l) => l());
}

/** Opens the tray on a job (the row's or the pill's tap). */
export function openUploadTray(jobId: string): void {
  setTray(jobId);
}

export function closeUploadTray(): void {
  setTray(null);
}

function subscribeTray(cb: () => void): () => void {
  trayListeners.add(cb);
  return () => trayListeners.delete(cb);
}

/** The job the tray is open on, or null while it is closed. */
export function useUploadTray(): string | null {
  return useSyncExternalStore(
    subscribeTray,
    () => trayJob,
    () => null,
  );
}

/**
 * App-wide reactions to the upload manager, mounted once with the pill (AppShell): when a post goes
 * live the feeds, the creator's posts and profile, and a delivery's bookings are fetched afresh
 * (5.11), and a job that fails or pauses buzzes `error` (2.5).
 */
export function useUploadEvents(): void {
  const qc = useQueryClient();
  const { user } = useSession();
  const uid = useRef<string | null>(null);
  useEffect(() => {
    uid.current = user?.id ?? null;
  }, [user]);
  useEffect(
    () =>
      uploadActions.onEvent((e) => {
        if (e.type === "failed" || e.type === "paused") {
          haptic("error");
          return;
        }
        const id = uid.current ?? getCreateMe()?.id ?? null;
        // Without a known id, the creator's own keys are refreshed by their prefix.
        for (const key of liveQueryKeys(e.job, id)) {
          void qc.invalidateQueries({ queryKey: key.filter((part) => part !== null) });
        }
      }),
    [qc],
  );
}
