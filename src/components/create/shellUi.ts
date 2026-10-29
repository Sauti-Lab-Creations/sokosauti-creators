// Hooks and small DOM helpers the flow shell shares (AppShell's + button, CreateFlow, Launcher,
// BrandWorkList, RootSnackbar, and the composer's way out): who is signed in, the device tier,
// mount and exit timing, the composer chunk, the touch ripple and leaving the flow for a page.
import { useCallback, useEffect, useMemo, useState, type PointerEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useSession } from "@/hooks/use-session";
import { BACK_STATE_KEY } from "@/lib/android/backStack";
import { readDeviceTier } from "@/lib/android/deviceTier";
import { listBookings } from "@/lib/collab.functions";
import { myProfile } from "@/lib/posts.functions";
import { closeCreate, getCreateMe } from "./createStore";
import { BRAND_WORK_STALE_MS, brandWorkKey } from "./flowShell";
import type { CreateMe } from "./types";

/** The composer's lazy chunk. Pressing + starts loading it, so it is usually ready by the pick. */
export const loadComposer = () => import("./Composer");

/** The press state layer every pressable in the flow carries: white 8%, 100 ms in, 200 ms out. */
export const STATE_LAYER =
  "pointer-events-none absolute inset-0 rounded-[inherit] bg-white/8 opacity-0 transition-opacity duration-200 group-active:opacity-100 group-active:duration-100 motion-reduce:transition-none";

/**
 * The tile ripple (spec 2.5): a circle from the touch point, scaling 0 to 1 over 280 ms, then
 * fading over 150 ms. None on the low tier. The host must be `relative overflow-hidden`.
 */
export function ripple(e: PointerEvent<HTMLElement>, lowTier: boolean): void {
  if (lowTier) return;
  const host = e.currentTarget;
  const r = host.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 2;
  const dot = document.createElement("span");
  if (typeof dot.animate !== "function") return;
  dot.setAttribute("aria-hidden", "true");
  Object.assign(dot.style, {
    position: "absolute",
    left: `${e.clientX - r.left - size / 2}px`,
    top: `${e.clientY - r.top - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "9999px",
    background: "var(--state-layer)",
    pointerEvents: "none",
    transform: "scale(0)",
  });
  host.appendChild(dot);
  dot
    .animate([{ transform: "scale(0)" }, { transform: "scale(1)" }], {
      duration: 280,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
      fill: "forwards",
    })
    .finished.then(
      () =>
        dot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: "forwards" }).finished,
    )
    .catch(() => undefined)
    .finally(() => dot.remove());
}

/** Whether the page has a user gesture in progress (pushes made now are not skippable). */
export function userActive(): boolean {
  const nav =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as Navigator & { userActivation?: { isActive?: boolean } });
  return nav?.userActivation?.isActive === true;
}

/** How long leaving the flow waits for its history entries to come off before it goes anyway. */
const LEAVE_WAIT_MS = 400;

/**
 * Leaves the flow for another page ("See all in Collabs", "Sign in", the brief's "Back to
 * Collabs"): closes it, waits until the flow's history entries are off (one swallowed pop, at most
 * 400 ms), then runs `go`, the navigation. The new page lands on the entry under the flow, so back
 * from it returns there, and no spare entry from a cancelled picker is left behind.
 */
export function leaveCreateThen(go: () => void): void {
  closeCreate();
  const start = performance.now();
  const step = () => {
    const state: unknown = window.history.state;
    const ours = !!state && typeof state === "object" && BACK_STATE_KEY in state;
    if (ours && performance.now() - start < LEAVE_WAIT_MS) {
      requestAnimationFrame(step);
      return;
    }
    go();
  };
  requestAnimationFrame(step);
}

/**
 * Keeps an element mounted for `exitMs` after `show` turns false, so it can animate out. `open`
 * turns true two frames after mounting, so the enter transition starts from the closed styles.
 */
export function usePresence(show: boolean, exitMs: number): { mounted: boolean; open: boolean } {
  const [mounted, setMounted] = useState(show);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (show) {
      setMounted(true);
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setOpen(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    setOpen(false);
    if (exitMs <= 0) {
      setMounted(false);
      return;
    }
    const timer = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(timer);
  }, [show, exitMs]);
  return { mounted: show || mounted, open: show && open };
}

/** Low tier (2 GB or less, Save-Data, or reduced motion): 120 ms fades instead of motion. */
export function useLowTier(): boolean {
  const [low, setLow] = useState(false);
  useEffect(() => {
    const update = () => setLow(readDeviceTier() === "low");
    update();
    let query: MediaQueryList | null = null;
    try {
      query = matchMedia("(prefers-reduced-motion: reduce)");
      query.addEventListener("change", update);
    } catch {
      query = null;
    }
    return () => query?.removeEventListener("change", update);
  }, []);
  return low;
}

type ProfileFields = {
  display_name?: string | null;
  handle?: string | null;
  niche?: string | null;
  city?: string | null;
  is_premium?: boolean | null;
};

/** How long the creator's profile is reused before the flow asks again. */
const PROFILE_STALE_MS = 5 * 60_000;

/**
 * The signed-in creator as the flow needs them, from the session and `myProfile` (the Account
 * page's query). Signed in with the profile still loading, the creator counts as Premium-less with
 * no posts yet, so the launcher shows its tiles at once and the first-post check errs on asking.
 * `ready`: the session is known (until then a signed-in creator would look signed out).
 */
export function useCreateMe(): { me: CreateMe | null; ready: boolean } {
  const { user, loading } = useSession();
  const profileFn = useServerFn(myProfile);
  const profileQuery = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
    staleTime: PROFILE_STALE_MS,
  });
  const p = profileQuery.data?.profile as ProfileFields | undefined;
  const postCount = profileQuery.data?.postCount ?? 0;
  const meta = user?.user_metadata as { full_name?: string; name?: string } | undefined;
  const fallbackName = meta?.full_name ?? meta?.name ?? "";
  const id = user?.id ?? null;
  const me = useMemo<CreateMe | null>(
    () =>
      id
        ? {
            id,
            displayName: p?.display_name?.trim() || fallbackName,
            handle: p?.handle ?? null,
            niche: p?.niche ?? null,
            city: p?.city ?? null,
            isPremium: p?.is_premium === true,
            postCount,
          }
        : null,
    [id, p?.display_name, p?.handle, p?.niche, p?.city, p?.is_premium, postCount, fallbackName],
  );
  return { me, ready: !loading };
}

/**
 * What pressing + warms up (S0): the composer chunk, and for a Premium creator the bookings the
 * launcher's brand work reads. Never awaited.
 */
export function usePrefetchCreate(): () => void {
  const qc = useQueryClient();
  const bookingsFn = useServerFn(listBookings);
  return useCallback(() => {
    void loadComposer().catch(() => undefined);
    const me = getCreateMe();
    if (!me?.isPremium) return;
    void qc.prefetchQuery({
      queryKey: brandWorkKey(me.id),
      queryFn: () => bookingsFn(),
      staleTime: BRAND_WORK_STALE_MS,
    });
  }, [qc, bookingsFn]);
}
