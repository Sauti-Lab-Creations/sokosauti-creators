import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  Flag,
  Loader2,
  MessageCircle,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { ReportSheet } from "@/components/report/ReportSheet";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { deleteStory, markStorySeen, startDirectConversation } from "@/lib/chat.functions";
import { agoWords, shortChatTime, timeLeft } from "@/lib/chat/chatTime";
import { stepPerson, stepStory, type StoryPos } from "@/lib/chat/storyOrder";
import {
  captionLines,
  expired,
  gestureOf,
  GONE_MS,
  HOLD_MS,
  playedShare,
  readMuted,
  saveMuted,
  SPINNER_AFTER_MS,
  tapDir,
  TAP_SLOP,
} from "@/lib/chat/storyView";
import type { StoryGroup } from "@/lib/chat/types";
import { PHOTO_MATTE, STORY_FOOT, STORY_NO_FOOT, storyPlace } from "@/lib/media/frames";
import { ChatAvatar } from "./ChatAvatar";
import { t } from "./copy";
import { SoundBars } from "./SoundBars";
import { drawLane } from "./storyLane";
import { requestAddStory } from "./storyShare";
import { DeleteDialog, ViewersSheet } from "./StoryOwnSheets";
import { useStoryViewers } from "./useStoryViewers";

/**
 * Stories this tab has already told the server it saw, as `<viewer id>:<story id>`: another
 * account signed in on the same tab still reports its own views.
 */
const told = new Set<string>();

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
const EASE = "cubic-bezier(0.2, 0, 0, 1)";
const EASE_ACCEL = "cubic-bezier(0.3, 0, 0.8, 0.15)";

type Sheet = "viewers" | "delete" | "report" | null;

/** The column the viewer draws in: the screen, at most 480 px wide (measured once mounted). */
function useColumn(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState(() =>
    typeof window === "undefined"
      ? { w: 360, h: 740 }
      : { w: Math.min(window.innerWidth, 480), h: window.innerHeight },
  );
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      if (el.clientWidth && el.clientHeight) setSize({ w: el.clientWidth, h: el.clientHeight });
    };
    read();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function useReducedMotion() {
  const [reduce, setReduce] = useState(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const on = () => setReduce(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduce;
}

/**
 * The story viewer (creators-social SPEC §8). Every story is whole at its own shape on black
 * (`storyPlace`): a tall one fills the screen with its controls over it on frosted glass, a wider
 * one is a plate with its caption under it. The lane's current segment is the brand's orange voice,
 * advancing with the story (photos 6 s, videos their length). A tap on the right 70 % goes on, the
 * left 30 % back; a swipe sideways changes person, down closes; press and hold pauses and hides
 * every control; keys: ← →, Shift for people, Space or K, M, Esc. A Pause button is in the
 * accessibility tree always (drawn when focused). Your own story shows the time left, Seen by, Add
 * and Delete; someone else's has Report story and, only where a chat may be opened (`can_message`),
 * Message. Order: a person's stories oldest first from the first unseen (`stepStory`); a story is
 * marked seen once its media has loaded, never during render and never your own.
 */
export function StoryViewer({
  groups,
  me,
  start,
  onClose,
}: {
  groups: StoryGroup[];
  me: string | undefined;
  start: StoryPos;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const seenFn = useServerFn(markStorySeen);
  const deleteFn = useServerFn(deleteStory);
  const startChatFn = useServerFn(startDirectConversation);

  const rootRef = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const col = useColumn(colRef);
  const reduce = useReducedMotion();

  // Stories you deleted here leave the lane at once (the tray refreshes when the viewer closes).
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(() => new Set());
  const list = useMemo(
    () =>
      deleted.size
        ? groups
            .map((g) => ({ ...g, stories: g.stories.filter((s) => !deleted.has(s.id)) }))
            .filter((g) => g.stories.length)
        : groups,
    [groups, deleted],
  );
  const [pos, setPos] = useState(start);
  const group = list.find((g) => g.user.id === pos.userId);
  const story = group?.stories[pos.index];
  const own = pos.userId === me;

  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [muted, setMuted] = useState(readMuted);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [dims, setDims] = useState<Record<string, { w: number; h: number }>>({});
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [offline, setOffline] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState<"delete" | "message" | null>(null);
  const [problem, setProblem] = useState<"refused" | "failed" | null>(null);
  const noteRef = useRef("");
  const closing = useRef(false);

  const viewers = useStoryViewers(story, own && (story?.viewer_count ?? 0) > 0);
  const views = viewers.data?.count ?? story?.viewer_count ?? 0;

  const playing =
    !!story &&
    loaded === story.id &&
    failed !== story.id &&
    gone !== story.id &&
    !paused &&
    !held &&
    !sheet &&
    !hidden;

  // ---- open, close, focus ----

  const close = useCallback(
    (fly?: boolean) => {
      if (closing.current) return;
      closing.current = true;
      const root = rootRef.current;
      const column = colRef.current;
      if (!root || typeof root.animate !== "function") return onClose();
      const time = reduce ? 120 : 200;
      if (!reduce && column) {
        column.animate(
          [
            { transform: column.style.transform || "none" },
            { transform: `${fly ? column.style.transform : ""} scale(0.9)`.trim() },
          ],
          { duration: time, easing: EASE_ACCEL, fill: "forwards" },
        );
      }
      root
        .animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: time,
          easing: reduce ? "linear" : EASE_ACCEL,
          fill: "forwards",
        })
        .finished.then(onClose, onClose);
    },
    [onClose, reduce],
  );

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    rootRef.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onVisible = () => setHidden(document.hidden);
    const onNet = () => setOffline(!navigator.onLine);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onNet);
    window.addEventListener("offline", onNet);
    onNet();
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onNet);
      window.removeEventListener("offline", onNet);
      if (back?.isConnected) back.focus();
    };
  }, []);

  // ---- moving through the stories ----

  const slideIn = useCallback(
    (dir: 1 | -1) => {
      const column = colRef.current;
      if (!column || typeof column.animate !== "function") return;
      column.animate(
        reduce
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [{ transform: `translateX(${dir * 100}%)` }, { transform: "translateX(0)" }],
        { duration: reduce ? 150 : 300, easing: EASE },
      );
    },
    [reduce],
  );

  const clock = useRef({ id: "", elapsed: 0, amp: 1, t: 0, last: 0, advanced: "" });

  const restart = useCallback(() => {
    clock.current.elapsed = 0;
    if (videoRef.current) videoRef.current.currentTime = 0;
  }, []);

  const step = useCallback(
    (dir: 1 | -1) => {
      const next = stepStory(list, me, pos, dir);
      if (!next) return close();
      if (next.userId === pos.userId && next.index === pos.index) return restart();
      if (next.userId !== pos.userId) slideIn(dir);
      setPos(next);
    },
    [close, list, me, pos, restart, slideIn],
  );

  const person = useCallback(
    (dir: 1 | -1) => {
      const next = stepPerson(list, me, pos.userId, dir);
      if (!next) {
        if (dir === 1) close();
        return;
      }
      slideIn(dir);
      setPos(next);
    },
    [close, list, me, pos.userId, slideIn],
  );

  // The clock calls the latest `step` without restarting for every render.
  const advanceRef = useRef(() => {});
  advanceRef.current = () => {
    if (!story || clock.current.advanced === story.id) return;
    clock.current.advanced = story.id;
    step(1);
  };

  // ---- the clock and the lane (one small canvas, redrawn only while it moves) ----

  const count = group?.stories.length ?? 0;
  const isVideo = story?.media_type === "video";
  const paint = useCallback(() => {
    const c = clock.current;
    const v = videoRef.current;
    const f =
      isVideo && v
        ? playedShare(0, { currentTime: v.currentTime, duration: v.duration })
        : playedShare(c.elapsed);
    drawLane(laneRef.current, { count, index: pos.index, f, amp: reduce ? 0 : c.amp, t: c.t });
    return f;
  }, [count, isVideo, pos.index, reduce]);

  useEffect(() => {
    if (!story) return;
    const c = clock.current;
    if (c.id !== story.id) {
      c.id = story.id;
      c.elapsed = 0;
      c.amp = 1;
      c.advanced = "";
    }
    let raf = 0;
    c.last = 0;
    const tick = (now: number) => {
      const dt = c.last ? Math.min(50, now - c.last) : 16;
      c.last = now;
      c.t += dt / 1000;
      c.amp += ((playing ? 1 : 0) - c.amp) * Math.min(1, dt / 120);
      if (playing && !isVideo) c.elapsed += dt;
      const f = paint();
      if (playing && f >= 1) return advanceRef.current();
      if (playing || c.amp > 0.02) raf = requestAnimationFrame(tick);
    };
    paint();
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [story, playing, isVideo, paint, col.w]);

  // A video plays only while the story does; with sound when the browser allows it.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
    if (!playing) {
      v.pause();
      return;
    }
    v.play().catch((e: unknown) => {
      if ((e as { name?: string } | null)?.name !== "NotAllowedError" || v.muted) return;
      // Unmuted autoplay refused: play muted and say so on the button (not saved as a choice).
      v.muted = true;
      setMuted(true);
      v.play().catch(() => {});
    });
  }, [playing, muted, story?.id, attempt]);

  // Seen once its media has loaded: never during render, never your own, once per session.
  useEffect(() => {
    if (!story || !me || own || loaded !== story.id || story.seen) return;
    const mark = `${me}:${story.id}`;
    if (told.has(mark)) return;
    told.add(mark);
    void seenFn({ data: { story_id: story.id } }).catch(() => told.delete(mark));
  }, [story, me, own, loaded, seenFn]);

  // A spinner only after 600 ms of waiting.
  useEffect(() => {
    setWaiting(false);
    if (!story || loaded === story.id || failed === story.id) return;
    const id = setTimeout(() => setWaiting(true), SPINNER_AFTER_MS);
    return () => clearTimeout(id);
  }, [story, loaded, failed, attempt]);

  // A story whose 24 hours ended before it loaded: said for 1.5 s, then the next. One that loads
  // (its file is still there) plays.
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  useEffect(() => {
    if (!story || !expired(story.expires_at)) return;
    setGone(story.id);
    const id = setTimeout(() => {
      if (loadedRef.current !== story.id) advanceRef.current();
    }, GONE_MS);
    return () => clearTimeout(id);
    // Only when a story becomes current: one that loaded first plays to its end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id]);

  // What the screen reader hears on every change.
  useEffect(() => {
    if (!story || !group) return;
    const vars = {
      i: pos.index + 1,
      n: group.stories.length,
      name: group.user.display_name || `@${group.user.handle}`,
      ago: agoWords(story.created_at),
    };
    const line = own ? t("viewer.liveOwn", vars) : t("viewer.live", vars);
    setSaid(noteRef.current ? `${noteRef.current} ${line}` : line);
    noteRef.current = "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id]);

  // The next photo starts loading while this one plays.
  useEffect(() => {
    const next = stepStory(list, me, pos, 1);
    const s = next && list.find((g) => g.user.id === next.userId)?.stories[next.index];
    if (s && s.media_type !== "video" && typeof Image !== "undefined")
      new Image().src = s.media_url;
  }, [list, me, pos]);

  // ---- gestures (a press that starts on a control is never a tap, hold or swipe) ----

  const press = useRef<{ x: number; y: number; moved: boolean; timer: number } | null>(null);
  const heldRef = useRef(false);
  const lastPointer = useRef(0);
  const lastPauseKey = useRef(0);
  heldRef.current = held;

  const dragTo = (dy: number) => {
    const column = colRef.current;
    const root = rootRef.current;
    if (!column || !root) return;
    const k = Math.min(1, Math.max(0, dy) / 300);
    column.style.transform = dy > 0 ? `translateY(${dy}px) scale(${1 - 0.1 * k})` : "";
    // The black lifts toward 40 % as the story follows the finger down.
    root.style.backgroundColor = dy > 0 ? `rgb(0 0 0 / ${1 - 0.6 * k})` : PHOTO_MATTE;
  };
  const settle = () => {
    const column = colRef.current;
    const root = rootRef.current;
    if (!column || !root) return;
    if (column.style.transform && typeof column.animate === "function" && !reduce) {
      column.animate([{ transform: column.style.transform }, { transform: "none" }], {
        duration: 200,
        easing: EASE,
      });
    }
    column.style.transform = "";
    root.style.backgroundColor = PHOTO_MATTE;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (sheet || closing.current || (e.pointerType === "mouse" && e.button !== 0)) return;
    if ((e.target as Element).closest("[data-control]")) return;
    const timer = window.setTimeout(() => setHeld(true), HOLD_MS);
    press.current = { x: e.clientX, y: e.clientY, moved: false, timer };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || heldRef.current) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) > TAP_SLOP) {
      p.moved = true;
      clearTimeout(p.timer);
    }
    if (p.moved && dy > 0 && dy > Math.abs(dx)) dragTo(dy);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    clearTimeout(p.timer);
    lastPointer.current = performance.now();
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    const wasHeld = heldRef.current;
    if (wasHeld) setHeld(false);
    const g = gestureOf({ dx, dy, held: wasHeld, own });
    if (g === "close") return close(true);
    settle();
    if (g === "viewers") setSheet("viewers");
    else if (g === "next-person") person(1);
    else if (g === "prev-person") person(-1);
    else if (g === "tap") {
      const r = colRef.current?.getBoundingClientRect();
      step(tapDir(e.clientX - (r?.left ?? 0), r?.width ?? col.w));
    }
  };
  const onPointerCancel = () => {
    const p = press.current;
    press.current = null;
    if (p) clearTimeout(p.timer);
    if (heldRef.current) setHeld(false);
    settle();
  };
  // A keyboard or a screen reader presses the zones as buttons; a finger's tap was handled above.
  const zone = (dir: 1 | -1) => () => {
    const now = performance.now();
    if (now - lastPointer.current < 600 || now - lastPauseKey.current < 600) return;
    step(dir);
  };

  // ---- keys and the focus trap ----

  const togglePause = () => setPaused((v) => !v);
  const toggleMute = () =>
    setMuted((m) => {
      saveMuted(!m);
      return !m;
    });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (sheet || closing.current) return;
    const target = e.target as HTMLElement;
    const onControl = !!target.closest("a, button") && !target.closest("[data-zone]");
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const dir = e.key === "ArrowRight" ? 1 : -1;
      if (e.shiftKey) person(dir);
      else step(dir);
    } else if (e.key === "k" || e.key === "K" || (e.key === " " && !onControl)) {
      e.preventDefault();
      lastPauseKey.current = performance.now();
      togglePause();
    } else if ((e.key === "m" || e.key === "M") && isVideo) {
      toggleMute();
    } else if (e.key === "Tab") {
      const items = Array.from(rootRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === rootRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  // ---- your own story: Add, Delete ----

  const addAnother = () => {
    close();
    requestAddStory();
  };

  const confirmDelete = async () => {
    if (!story || busy) return;
    setBusy("delete");
    setProblem(null);
    try {
      const out = await deleteFn({ data: { story_id: story.id } });
      if (!out.ok && out.reason === "refused") {
        setProblem("refused");
        return;
      }
      void qc.invalidateQueries({ queryKey: ["stories"] });
      setSheet(null);
      // The next of your stories follows; after your last (or only) one the viewer closes.
      if (pos.index >= (group?.stories.length ?? 1) - 1) {
        setSaid(t("delete.done"));
        close();
        return;
      }
      noteRef.current = t("delete.done");
      setDeleted((d) => new Set(d).add(story.id));
    } catch {
      setProblem("failed");
    } finally {
      setBusy(null);
    }
  };

  const message = async () => {
    if (!group || busy) return;
    setBusy("message");
    try {
      const { conversation_id } = await startChatFn({ data: { peer_id: group.user.id } });
      onClose();
      void navigate({ to: "/chat/$conversationId", params: { conversationId: conversation_id } });
    } catch {
      setSaid(t("convo.error"));
    } finally {
      setBusy(null);
    }
  };

  if (!group || !story) return null;

  // ---- layout: the story whole (storyPlace), the chrome over it or around it ----

  const hasFoot = own || group.can_message;
  const dim = dims[story.id];
  const place = storyPlace(col.w, col.h, dim?.w ?? 0, dim?.h ?? 0, {
    capLines: captionLines(story.caption, col.w),
    footH: hasFoot ? STORY_FOOT : STORY_NO_FOOT,
  });
  const tall = place.kind === "tall";
  const chrome = `transition-opacity duration-[180ms] ease-standard motion-reduce:transition-none ${
    held ? "pointer-events-none opacity-0" : "opacity-100"
  }`;
  const name = group.user.display_name || `@${group.user.handle}`;
  const first = name.replace(/^@/, "").split(/\s+/)[0] ?? name;
  const badge = !own && group.user.verified && group.user.is_premium;
  const alt = story.caption?.trim() || (own ? t("viewer.own") : t("viewer.alt", { name }));
  const box = { left: place.left, top: place.top, width: place.width, height: place.height };
  const shown = loaded === story.id;
  const err = failed === story.id;
  const lost = gone === story.id && !shown;
  // Chrome on glass over a tall picture; on black where there is none (couldn't load, gone).
  const glass = tall && !err && !lost ? "story-glass" : "";
  const mediaCls = `pointer-events-none absolute select-none object-contain transition-opacity duration-200 motion-reduce:transition-none ${
    shown ? "opacity-100" : "opacity-0"
  }`;
  const key = `${story.id}:${attempt}`;
  const onSize = (w: number, h: number) =>
    w > 0 && h > 0 && setDims((d) => (d[story.id] ? d : { ...d, [story.id]: { w, h } }));
  const timeText = own
    ? t("own.time", {
        ago: shortChatTime(story.created_at),
        left: story.expires_at ? timeLeft(story.expires_at) : "",
      })
    : shortChatTime(story.created_at);
  const capBottom = `calc(${(hasFoot ? STORY_FOOT : 16) + 4}px + env(safe-area-inset-bottom))`;
  const seenStack = (viewers.data?.viewers ?? []).slice(0, 3);
  const authorCls = `pointer-events-auto mr-1 flex h-11 min-w-0 shrink items-center gap-[9px] rounded-full pl-1 pr-3.5 ${glass}`;
  const author = (
    <>
      <span className="rounded-full shadow-[0_0_0_1px_rgb(255_255_255/0.22)]">
        <ChatAvatar
          size={34}
          name={name}
          photo={group.user.avatar_url}
          brand={group.user.is_brand}
        />
      </span>
      <span className="flex min-w-0 items-baseline gap-[7px]">
        <b className="truncate text-[14.5px] font-semibold tracking-[-0.01em]">
          {own ? t("viewer.own") : name}
        </b>
        {badge && <VerifiedBadge className="h-4 w-4 self-center" />}
        <time
          dateTime={story.created_at}
          className="shrink-0 whitespace-nowrap text-[12.5px] text-white/75"
        >
          {timeText}
        </time>
      </span>
    </>
  );

  const viewer = (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={own ? t("viewer.own") : t("viewer.label", { name })}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
      className="story-open fixed inset-0 z-[70] select-none outline-none"
      style={{ backgroundColor: PHOTO_MATTE, touchAction: "none", WebkitTouchCallout: "none" }}
    >
      <div
        ref={colRef}
        className="relative mx-auto h-full w-full max-w-[480px] overflow-hidden text-white"
      >
        {!err &&
          (isVideo ? (
            <video
              key={key}
              ref={videoRef}
              src={story.media_url}
              playsInline
              preload="auto"
              muted={muted}
              disablePictureInPicture
              aria-label={alt}
              draggable={false}
              onLoadedMetadata={(e) =>
                onSize(e.currentTarget.videoWidth, e.currentTarget.videoHeight)
              }
              onLoadedData={(e) => {
                onSize(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
                setLoaded(story.id);
              }}
              onEnded={() => advanceRef.current()}
              onError={() => setFailed(story.id)}
              className={mediaCls}
              style={box}
            />
          ) : (
            <img
              key={key}
              src={story.media_url}
              alt={alt}
              draggable={false}
              onLoad={(e) => {
                onSize(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
                setLoaded(story.id);
              }}
              onError={() => setFailed(story.id)}
              className={mediaCls}
              style={box}
            />
          ))}

        {tall && !err && (
          <>
            <div
              aria-hidden
              className={`pointer-events-none absolute inset-x-0 top-0 h-[132px] bg-[linear-gradient(rgb(0_0_0/0.55),rgb(0_0_0/0.22)_50%,transparent)] ${chrome}`}
            />
            <div
              aria-hidden
              className={`pointer-events-none absolute inset-x-0 bottom-0 h-[180px] bg-[linear-gradient(transparent,rgb(0_0_0/0.28)_45%,rgb(0_0_0/0.6))] ${chrome}`}
            />
          </>
        )}

        <button
          type="button"
          data-zone=""
          aria-label={t("viewer.prev")}
          onClick={zone(-1)}
          className="absolute inset-y-0 left-0 z-[2] w-[30%] outline-none focus-visible:shadow-[inset_0_0_0_2px_rgb(255_255_255/0.6)]"
        />
        <button
          type="button"
          data-zone=""
          aria-label={t("viewer.next")}
          onClick={zone(1)}
          className="absolute inset-y-0 right-0 z-[2] w-[70%] outline-none focus-visible:shadow-[inset_0_0_0_2px_rgb(255_255_255/0.6)]"
        />

        {waiting && !shown && !err && !lost && (
          <div
            role="status"
            aria-label={t("viewer.loading")}
            className="pointer-events-none absolute inset-x-6 top-1/2 z-[3] flex -translate-y-1/2 flex-col items-center gap-3 text-center"
          >
            <Loader2 aria-hidden className="h-[30px] w-[30px] animate-spin text-white/80" />
            {offline && <p className="text-[14px] text-white/75">{t("viewer.offline")}</p>}
          </div>
        )}
        {lost && (
          <p
            role="status"
            className="pointer-events-none absolute inset-x-6 top-1/2 z-[3] -translate-y-1/2 text-center text-[15px] text-white/85"
          >
            {t("viewer.gone")}
          </p>
        )}
        {err && (
          <div
            role="alert"
            className="pointer-events-none absolute inset-x-6 top-1/2 z-[3] -translate-y-1/2 text-center"
          >
            <h3 className="mb-1.5 font-display text-lg font-bold">{t("verror.title")}</h3>
            <p className="mb-4 text-[14px] text-white/70">{t("verror.body")}</p>
            <button
              type="button"
              data-control=""
              onClick={() => {
                setFailed(null);
                setAttempt((n) => n + 1);
              }}
              className="story-glass pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full px-[18px] text-[14.5px] font-semibold"
            >
              <RefreshCw aria-hidden className="h-[18px] w-[18px]" />
              {t("verror.retry")}
            </button>
          </div>
        )}

        {/* The lane and the author row */}
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 z-[3] px-2 pt-[calc(8px+env(safe-area-inset-top))] ${chrome}`}
        >
          <canvas
            ref={laneRef}
            role="progressbar"
            aria-label={t("viewer.progressLabel")}
            aria-valuemin={1}
            aria-valuemax={count}
            aria-valuenow={pos.index + 1}
            aria-valuetext={t("viewer.progress", { i: pos.index + 1, n: count })}
            className="mx-0.5 block h-3.5 w-[calc(100%-4px)]"
          />
          <div className="mt-0.5 flex h-12 items-center gap-0.5 pl-1">
            {own ? (
              <Link to="/account" data-control="" aria-label={t("me")} className={authorCls}>
                {author}
              </Link>
            ) : (
              <Link
                to="/c/$handle"
                params={{ handle: group.user.handle }}
                data-control=""
                aria-label={t("viewer.author", {
                  name,
                  verified: badge ? t("row.verified") : "",
                  h: group.user.handle,
                })}
                className={authorCls}
              >
                {author}
              </Link>
            )}
            <span className="flex-1" />
            <button
              type="button"
              data-control=""
              onClick={togglePause}
              aria-label={paused ? t("viewer.play") : t("viewer.pause")}
              className="sr-only focus-visible:not-sr-only focus-visible:pointer-events-auto focus-visible:grid focus-visible:h-11 focus-visible:w-11 focus-visible:shrink-0 focus-visible:place-items-center focus-visible:rounded-full"
            >
              <span className={`grid h-[38px] w-[38px] place-items-center rounded-full ${glass}`}>
                {paused ? (
                  <Play aria-hidden className="h-5 w-5" />
                ) : (
                  <Pause aria-hidden className="h-5 w-5" />
                )}
              </span>
            </button>
            {isVideo && (
              <button
                type="button"
                data-control=""
                onClick={toggleMute}
                aria-pressed={!muted}
                aria-label={muted ? t("viewer.soundOff") : t("viewer.soundOn")}
                className="pointer-events-auto grid h-11 w-11 shrink-0 place-items-center rounded-full"
              >
                <span className={`grid h-[38px] w-[38px] place-items-center rounded-full ${glass}`}>
                  <SoundBars muted={muted} speaking={playing} />
                </span>
              </button>
            )}
            {!own && (
              <button
                type="button"
                data-control=""
                onClick={() => setSheet("report")}
                aria-label="Report story"
                className="pointer-events-auto grid h-11 w-11 shrink-0 place-items-center rounded-full"
              >
                <span className={`grid h-[38px] w-[38px] place-items-center rounded-full ${glass}`}>
                  <Flag aria-hidden className="h-5 w-5" />
                </span>
              </button>
            )}
            <button
              type="button"
              data-control=""
              onClick={() => close()}
              aria-label={t("viewer.close")}
              className="pointer-events-auto grid h-11 w-11 shrink-0 place-items-center rounded-full"
            >
              <span className={`grid h-[38px] w-[38px] place-items-center rounded-full ${glass}`}>
                <X aria-hidden className="h-[21px] w-[21px]" />
              </span>
            </button>
          </div>
        </div>

        {/* The caption: on glass over a tall story, under a plate on black */}
        {story.caption?.trim() &&
          !err &&
          (tall ? (
            <div
              aria-hidden
              className={`pointer-events-none absolute inset-x-3 z-[3] flex ${chrome}`}
              style={{ bottom: capBottom }}
            >
              <p className="story-glass line-clamp-3 rounded-2xl px-3.5 py-2.5 text-[15px] leading-[1.45]">
                {story.caption}
              </p>
            </div>
          ) : (
            <p
              aria-hidden
              className={`pointer-events-none absolute inset-x-[18px] z-[3] line-clamp-3 text-[15px] leading-[1.45] text-white/90 ${chrome}`}
              style={{ top: place.top + place.height + 14 }}
            >
              {story.caption}
            </p>
          ))}

        {/* The footer: your story's Seen by / Add / Delete, or Message where it is allowed */}
        {hasFoot && (
          <div
            className={`pointer-events-none absolute inset-x-0 bottom-0 z-[3] flex items-center gap-2 px-3 pb-[calc(14px+env(safe-area-inset-bottom))] ${chrome}`}
          >
            {own ? (
              <>
                {views > 0 ? (
                  <button
                    type="button"
                    data-control=""
                    onClick={() => setSheet("viewers")}
                    aria-label={t("own.seenA11y", { n: views })}
                    className="story-glass pointer-events-auto flex h-11 items-center gap-2.5 whitespace-nowrap rounded-full pl-1.5 pr-3.5 text-[14px] font-semibold"
                  >
                    {seenStack.length > 0 && (
                      <span aria-hidden className="flex">
                        {seenStack.map((v, i) => (
                          <span
                            key={v.peer.id}
                            className={`rounded-full shadow-[0_0_0_2px_#1a1714] ${i ? "-ml-2" : ""}`}
                          >
                            <ChatAvatar
                              size={26}
                              name={v.peer.display_name || v.peer.handle}
                              photo={v.peer.avatar_url}
                              brand={v.peer.is_brand}
                            />
                          </span>
                        ))}
                      </span>
                    )}
                    <span className={seenStack.length ? "" : "pl-2"}>
                      {t("own.seenBy", { n: views })}
                    </span>
                  </button>
                ) : (
                  <span className="story-glass flex h-11 items-center whitespace-nowrap rounded-full px-4 text-[14px] font-semibold text-white/85">
                    {t("own.noViews")}
                  </span>
                )}
                <span className="flex-1" />
                <button
                  type="button"
                  data-control=""
                  onClick={addAnother}
                  aria-label={t("own.add")}
                  className="story-glass pointer-events-auto inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full pl-3 pr-[18px] text-[14.5px] font-semibold tracking-[-0.01em]"
                >
                  <span className="grid h-[22px] w-[22px] place-items-center rounded-full bg-primary-cta">
                    <Plus aria-hidden className="h-[13px] w-[13px]" strokeWidth={2.8} />
                  </span>
                  {t("own.addPill")}
                </button>
                <button
                  type="button"
                  data-control=""
                  onClick={() => {
                    setProblem(null);
                    setSheet("delete");
                  }}
                  aria-label={t("own.delete")}
                  className="pointer-events-auto grid h-11 w-11 shrink-0 place-items-center rounded-full"
                >
                  <span className="story-glass grid h-[38px] w-[38px] place-items-center rounded-full">
                    <Trash2 aria-hidden className="h-5 w-5" />
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                data-control=""
                onClick={() => void message()}
                aria-label={t("viewer.messageA11y", { name })}
                aria-busy={busy === "message" || undefined}
                className="story-glass pointer-events-auto inline-flex h-11 max-w-full items-center gap-2 rounded-full px-[18px] text-[14.5px] font-semibold tracking-[-0.01em]"
              >
                {busy === "message" ? (
                  <Loader2 aria-hidden className="h-[19px] w-[19px] animate-spin" />
                ) : (
                  <MessageCircle aria-hidden className="h-[19px] w-[19px]" />
                )}
                <span className="truncate">{t("viewer.message", { first })}</span>
              </button>
            )}
          </div>
        )}
      </div>

      <p aria-live="polite" className="sr-only">
        {said}
      </p>

      {sheet === "delete" && (
        <DeleteDialog
          views={views}
          busy={busy === "delete"}
          problem={problem}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            setSheet(null);
            rootRef.current?.focus();
          }}
        />
      )}
      {sheet === "viewers" && (
        <ViewersSheet
          story={story}
          index={pos.index}
          total={count}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === "report" && (
        <ReportSheet
          subjects={[
            {
              type: "story",
              id: story.id,
              label: t("report.story"),
              name: t("report.storyName", { h: group.user.handle }),
            },
            {
              type: "profile",
              id: group.user.id,
              label: t("report.account", { h: group.user.handle }),
              name: group.user.display_name,
            },
          ]}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
  // Over everything, whatever the page's own stacking (rendered in place without a document).
  return typeof document === "undefined" ? viewer : createPortal(viewer, document.body);
}
