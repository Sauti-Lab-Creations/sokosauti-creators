// The create flow's root, mounted by AppShell (spec 2.2, 2.3 and 2.5). It renders the launcher, the
// lazy composer and the mixed dialog for the flow store's state, and wires the flow to the page:
// - Android back: one history entry per layer through useBackStack, synced inside the tap that
//   opens a layer (before the picker click) and after every change; each back reaches the machine
//   as BACK.
// - The machine's shell effects: the picker click, haptics and the guard entry. The composer owns
//   the ones that happen on it: its snackbar and the handoff flight (Composer.tsx).
// - The status bar colour per screen, focus on open and close, and closing the flow (with no
//   history work) when the route changes under it.
// The background is made inert by AppShell while the flow is open.
import { Component, Suspense, lazy, useCallback, useEffect, useRef, type ReactNode } from "react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { SKELETON } from "@/components/collab/ui";
import type { BackEvent } from "@/lib/android/backStack";
import { haptic } from "@/lib/android/haptics";
import { pushThemeColor } from "@/lib/android/themeColor";
import { useBackStack } from "@/lib/android/useBackStack";
import { MAX_PHOTOS } from "@/lib/create/inferType";
import {
  LAUNCHER,
  backLayers,
  backOverlay,
  surfaces,
  themeFor,
  type CreateEffect,
  type LauncherIntent,
} from "./createMachine";
import {
  bootCreate,
  closeCreate,
  dispatchCreate,
  getCreateFlow,
  onCreateEffect,
  setCreateEnv,
  subscribeCreate,
  useComposerAppBar,
  useCreate,
} from "./createStore";
import { composerFlowOf } from "./flowShell";
import { Launcher, type LeaveTo } from "./Launcher";
import { MixedDialog } from "./MixedDialog";
import { clickPicker } from "./pickers";
import {
  leaveCreateThen,
  loadComposer,
  useCreateMe,
  useLowTier,
  usePresence,
  userActive,
} from "./shellUi";
import type { CollabContext, ComposingFlow, LauncherFlow, ReadingFlow } from "./types";

const Composer = lazy(loadComposer);

/** CreateFlow instances mounted (one per AppShell). */
let shells = 0;
/** The page the flow was opened on, and what had focus then (the + or Collabs' Upload). */
let openedOn: string | null = null;
let returnFocus: HTMLElement | null = null;

const COMPOSER_EXIT_MS = 250;
const LAUNCHER_EXIT_MS = 200;
const LOW_TIER_MS = 120;

export function CreateFlow() {
  const flow = useCreate();
  const { me, ready } = useCreateMe();
  const lowTier = useLowTier();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    setCreateEnv({ me });
  }, [me]);

  // Signed out with the composer open (the session ended): nothing can be posted, so it closes.
  const signedOut = ready && !me;
  useEffect(() => {
    if (signedOut && surfaces(getCreateFlow()).composer) closeCreate();
  }, [signedOut]);

  // ---- Android back ----
  // False when Chrome drew a predictive-back transition: the layer leaves without our animation.
  const animate = useRef(true);
  const { sync, gesture, forget, dropStale } = useBackStack({
    layers: backLayers(flow),
    ...backOverlay(flow),
    onBack: (e: BackEvent) => {
      animate.current = e.animate;
      dispatchCreate({ type: "BACK" });
    },
  });
  useEffect(() => {
    animate.current = true;
  });

  // After Android closed the app mid-pick: the upload summary comes back, and the launcher opens
  // with its recovery banner (S1-e, once per page load). Waits for the session, so a signed-in
  // creator never sees sign-in; a session that couldn't be read at first (a refresh that failed
  // offline) boots it again when it comes back. The history entries the closed page left are that
  // launcher's; when the flow stays closed they come off, so back works at once (after the back
  // stack was made, which adopted them).
  const meId = me?.id ?? null;
  useEffect(() => {
    if (!ready) return;
    bootCreate();
    if (getCreateFlow().s === "closed") dropStale();
  }, [ready, meId, dropStale]);

  // History follows every change at once, inside the tap that made it (the hook's own sync runs a
  // frame later). Opening also notes where focus returns and which page the flow belongs to.
  useEffect(
    () =>
      subscribeCreate(() => {
        const f = getCreateFlow();
        if (f.s !== "closed" && openedOn === null) {
          openedOn = window.location.pathname;
          returnFocus =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }
        sync(backLayers(f), backOverlay(f));
      }),
    [sync],
  );

  // ---- The machine's UI effects ----
  const lastPick = useRef<{ intent: LauncherIntent; collab: CollabContext | null }>({
    intent: "upload",
    collab: null,
  });

  useEffect(
    () =>
      onCreateEffect((e: CreateEffect) => {
        switch (e.type) {
          case "openPicker": {
            // The composer entry goes on before the click, inside the same tap (S2).
            const f = getCreateFlow();
            sync(backLayers(f), backOverlay(f));
            if (
              f.s === "picking" &&
              f.from === "launcher" &&
              !f.composer &&
              e.intent !== "append"
            ) {
              const intent = e.intent === "replace" ? "upload" : e.intent;
              lastPick.current = { intent, collab: f.collab };
            }
            if (!clickPicker(e.picker)) {
              queueMicrotask(() => dispatchCreate({ type: "PICKER_CANCEL" }));
            }
            return;
          }
          case "haptic":
            haptic(e.name);
            return;
          case "armGuard":
            // Pushed now only inside a gesture (a camera's answer is not one): otherwise at the
            // next touch, so Chrome never marks the entry skippable.
            if (userActive()) gesture();
            return;
          // "snack" and "handoff" happen on the composer, which shows and runs them.
          default:
            return;
        }
      }),
    [sync, gesture],
  );

  // ---- Leaving ----
  const leaving = useRef(false);
  const leave = useCallback(
    (to: LeaveTo) => {
      // The flow's entries come off first, so back from the new page lands where the creator was.
      leaving.current = true;
      leaveCreateThen(() => void navigate({ to }));
    },
    [navigate],
  );

  // A route change while the flow is open (a link inside it) closes it with no history work.
  useEffect(() => {
    if (getCreateFlow().s === "closed" || openedOn === null || openedOn === pathname) return;
    leaving.current = true;
    forget();
    closeCreate();
  }, [pathname, forget]);

  // The last AppShell went away with the flow still open (a page without the shell).
  useEffect(() => {
    shells++;
    return () => {
      shells--;
      setTimeout(() => {
        if (shells === 0 && getCreateFlow().s !== "closed") closeCreate();
      }, 0);
    };
  }, []);

  // ---- Status bar, scrolling and focus ----
  const open = flow.s !== "closed";
  const appBar = useComposerAppBar();
  const themeHex = themeFor(flow, { appBar });
  useEffect(() => (open ? pushThemeColor(themeHex) : undefined), [open, themeHex]);

  // The feed stays put under the flow: a swipe on the launcher never scrolls the page behind it.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, [open]);

  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const target = returnFocus;
    returnFocus = null;
    openedOn = null;
    if (leaving.current) {
      leaving.current = false;
      return;
    }
    const el =
      target && target.isConnected && target !== document.body
        ? target
        : document.querySelector<HTMLElement>("[data-create-fab]");
    el?.focus({ preventScroll: true });
  }, [open]);

  // ---- What is on screen ----
  const shown = surfaces(flow);
  const handingOff = flow.s === "handoff";
  const prevS = useRef(flow.s);
  const afterHandoff = prevS.current === "handoff";
  useEffect(() => {
    prevS.current = flow.s;
  });
  const exitMs = (full: number) =>
    afterHandoff || !animate.current ? 0 : lowTier ? LOW_TIER_MS : full;

  // The launcher keeps its last state while it animates out.
  const liveLauncher: LauncherFlow | null =
    flow.s === "launcher"
      ? flow
      : flow.s === "picking" && flow.launcher
        ? flow.launcher
        : shown.launcher
          ? LAUNCHER
          : null;
  const lastLauncher = useRef<LauncherFlow>(LAUNCHER);
  if (liveLauncher) lastLauncher.current = liveLauncher;

  // The composer keeps its last state through the handoff and while it animates out.
  const liveComposer = composerFlowOf(flow, null);
  const lastComposer = useRef<ReadingFlow | ComposingFlow | null>(null);
  if (liveComposer) lastComposer.current = liveComposer;
  const composerPresence = usePresence(shown.composer, exitMs(COMPOSER_EXIT_MS));
  const composerFlow = liveComposer ?? lastComposer.current;
  useEffect(() => {
    if (!composerPresence.mounted && !shown.composer) lastComposer.current = null;
  }, [composerPresence.mounted, shown.composer]);

  // A new key per opening, so a composer that failed once gets a fresh try.
  const session = useRef(0);
  const sessionOpen = useRef(false);
  if (open && !sessionOpen.current) session.current++;
  sessionOpen.current = open;

  // The error card's "Choose another": the picker the rejected pick came from, inside this tap.
  const chooseAnother = useCallback(() => {
    const f = getCreateFlow();
    const card = f.s === "launcher" ? f.card : null;
    if (card?.reason === "mismatch") {
      dispatchCreate({ type: "PICK", intent: "brand", collab: card.collab });
      return;
    }
    const last = lastPick.current;
    dispatchCreate({ type: "PICK", intent: last.intent, collab: last.collab ?? undefined });
  }, []);

  // The composer slides away when it leaves (its own handoff fade runs on Post).
  const composerLeaving = !shown.composer;
  const composerStyle = composerLeaving
    ? lowTier || !animate.current || afterHandoff
      ? { opacity: 0, transition: `opacity ${LOW_TIER_MS}ms linear` }
      : {
          transform: "translateY(100%)",
          transition: `transform ${COMPOSER_EXIT_MS}ms var(--ease-emph-accel)`,
        }
    : undefined;

  const mixed = flow.s === "composing" && flow.layer === "mixed" ? flow.mixed : null;

  return (
    <>
      <Launcher
        show={shown.launcher}
        state={liveLauncher ?? lastLauncher.current}
        covered={shown.composer}
        handingOff={handingOff}
        exitMs={exitMs(LAUNCHER_EXIT_MS)}
        me={me}
        lowTier={lowTier}
        onLeave={leave}
        onChooseAnother={chooseAnother}
      />
      {composerPresence.mounted && composerFlow && me ? (
        <div
          className="fixed inset-0 z-[70]"
          inert={composerLeaving || handingOff}
          style={composerStyle}
        >
          <ComposerBoundary key={session.current}>
            <Suspense fallback={<ComposerLoading />}>
              <Composer flow={composerFlow} me={me} lowTier={lowTier} />
            </Suspense>
          </ComposerBoundary>
        </div>
      ) : null}
      {mixed ? (
        <MixedDialog
          photos={Math.min(mixed.photos.length, MAX_PHOTOS)}
          lowTier={lowTier}
          onChoose={(choice) => dispatchCreate({ type: "CHOOSE_MIXED", choice })}
        />
      ) : null}
    </>
  );
}

/** While the composer chunk loads (it is prefetched when + is pressed, so rarely seen). */
function ComposerLoading() {
  return (
    <div className="fixed inset-0 z-[70] mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-background">
      <div className="flex h-14 items-center px-14">
        <span className={`${SKELETON} h-[18px] w-[120px]`} />
      </div>
      <div className={`${SKELETON} mx-4 mt-2 aspect-[4/5] max-h-[min(56dvh,520px)] rounded-2xl`} />
    </div>
  );
}

/**
 * A composer that fails to load or render closes the flow instead of taking the page down. The
 * caption is kept in sessionStorage (S5-k), so the next composer brings it back.
 */
class ComposerBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("The composer failed; closing the create flow.", error);
    dispatchCreate({ type: "CLOSE" });
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
