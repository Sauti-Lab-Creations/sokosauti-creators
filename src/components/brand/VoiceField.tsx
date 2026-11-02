import { useEffect, useRef, type MutableRefObject } from "react";
import { cn } from "@/lib/utils";

/**
 * SokoSauti's voice: waveform strands that run through a title and "speak" with syllable bursts and
 * pauses. A port of the SokoSauti brand app's homepage VoiceField (src/components/home/VoiceField.tsx
 * there) on requestAnimationFrame instead of GSAP. The creators app uses it behind the auth titles
 * (creators-social SPEC §4.2, §9) with the phone props (`quiet`): it speaks for `restAfterMs` after
 * load and after each `speakKey` change, then rests on a still frame (WCAG 2.2.2); each keystroke
 * sends one "word" along the strands (`handle.pulse`). It pauses off screen and in hidden tabs,
 * caps the pixel ratio at 2 and draws one still frame under reduced motion. Decorative only.
 */

/** Each strand is one waveform line; `spread` scales amplitude, `alpha`/`width` give depth. */
const STRANDS = [
  { spread: 1.0, freq: 0.012, speed: 2.1, phase: 0.0, alpha: 0.95, width: 2.2 },
  { spread: 0.82, freq: 0.0145, speed: 2.6, phase: 1.1, alpha: 0.55, width: 1.4 },
  { spread: 0.66, freq: 0.0095, speed: 1.7, phase: 2.3, alpha: 0.42, width: 1.2 },
  { spread: 0.9, freq: 0.017, speed: 3.0, phase: 3.4, alpha: 0.32, width: 1.1 },
  { spread: 0.5, freq: 0.011, speed: 2.3, phase: 4.6, alpha: 0.28, width: 1.0 },
  { spread: 0.74, freq: 0.0205, speed: 3.4, phase: 5.2, alpha: 0.22, width: 1.0 },
  { spread: 0.38, freq: 0.0135, speed: 1.9, phase: 0.7, alpha: 0.18, width: 1.0 },
];

const STEP = 5; // px between samples along a strand

/** The homepage hero's voice, and the phone's quiet one behind a form title. */
const PRESETS = {
  hero: {
    amplitude: (w: number) => Math.min(150, Math.max(70, w * 0.1)),
    speech: 0.0085,
    freq: 1,
    speed: 1,
    intensity: 1,
    anchorAt: 0.5,
    wordSpeed: 620,
    wordLife: 1.8,
    wordLoud: 1.4,
    wordSigma: 70,
  },
  quiet: {
    amplitude: (w: number) => Math.max(16, Math.min(24, w * 0.058)),
    speech: 0.016,
    freq: 1.6,
    speed: 0.55,
    intensity: 0.6,
    anchorAt: 0.56,
    wordSpeed: 420,
    wordLife: 1.6,
    wordLoud: 0.7,
    wordSigma: 60,
  },
} as const;

/** Full strength across the field, easing out only over the outer tenth. */
function taper(t: number) {
  const s = (e0: number, e1: number, v: number) => {
    const k = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
    return k * k * (3 - 2 * k);
  };
  return s(0, 0.12, t) * s(1, 0.88, t);
}

/** Speech-like loudness at u: syllables on slower word and phrase swells, with real pauses. */
function speech(u: number) {
  const syllables = Math.sin(u * 1.7) * 0.5 + 0.5;
  const words = Math.sin(u * 0.53 + 1.3) * 0.5 + 0.5;
  const phrases = Math.sin(u * 0.17 + 0.4) * 0.6 + 0.4;
  return Math.max(0, syllables * words * phrases * 1.6 - 0.08);
}

/** What a page can do with a mounted voice: send one "word" from a point along the strands. */
export type VoiceFieldHandle = { pulse: (clientX: number) => void };

export interface VoiceFieldProps {
  className?: string;
  /** The phone's calm voice behind a form title (smaller, slower, dimmer). Default: the hero's. */
  quiet?: boolean;
  /** Speak for this long after load, a `speakKey` change or a pulse, then rest. Default: never rests. */
  restAfterMs?: number;
  /** Changing it re-measures `[data-voice-anchor]` and speaks again (a step change). */
  speakKey?: string | number;
  /** The element the strands run through. Default: `[data-voice-anchor]` in the document. */
  anchorSelector?: string;
  /** Receives `{ pulse }` while mounted. */
  handle?: MutableRefObject<VoiceFieldHandle | null>;
}

export function VoiceField({
  className,
  quiet = false,
  restAfterMs,
  speakKey,
  anchorSelector = "[data-voice-anchor]",
  handle,
}: VoiceFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const speakRef = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !host || !ctx) return;
    const p = quiet ? PRESETS.quiet : PRESETS.hero;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    let width = 0;
    let height = 0;
    let centerY = 0;
    let maxAmp = 0;
    let time = 3.2; // a still frame that already shows a phrase
    let frame = 0;
    let last = 0;
    let visible = true;
    let spokeAt = performance.now();
    const words: Array<{ x: number; born: number }> = [];

    const draw = (dt: number) => {
      time += dt * p.speed;
      for (let i = words.length - 1; i >= 0; i--) {
        if (time - words[i]!.born > p.wordLife) words.splice(i, 1);
      }
      ctx.clearRect(0, 0, width, height);
      if (!width) return;
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const flow = time * 1.15;
      for (const strand of STRANDS) {
        ctx.beginPath();
        for (let x = -STEP; x <= width + STEP; x += STEP) {
          let loud = 0.12 + speech(x * p.speech - flow) * 0.88;
          for (const word of words) {
            const age = time - word.born;
            const front = Math.abs(Math.abs(x - word.x) - age * p.wordSpeed);
            loud +=
              Math.exp(-(front * front) / (2 * p.wordSigma ** 2)) *
              (1 - age / p.wordLife) *
              p.wordLoud;
          }
          const amp = maxAmp * strand.spread * loud * taper(x / width);
          const f = strand.freq * p.freq;
          const wave =
            Math.sin(x * f + time * strand.speed + strand.phase) * 0.75 +
            Math.sin(x * f * 2.3 - time * strand.speed * 0.6) * 0.25;
          const y = centerY + wave * amp;
          if (x === -STEP) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        // Warm brand orange at the core, cooling to white on the outer strands.
        const g = Math.round(255 - strand.alpha * 164);
        const b = Math.round(255 - strand.alpha * 214);
        const peak = strand.alpha * p.intensity;
        const side = strand.alpha * 0.7 * p.intensity;
        const grad = ctx.createLinearGradient(0, 0, width, 0);
        grad.addColorStop(0, `rgba(255,${g},${b},0)`);
        grad.addColorStop(0.1, `rgba(255,${g},${b},${side})`);
        grad.addColorStop(0.5, `rgba(255,${g},${b},${peak})`);
        grad.addColorStop(0.9, `rgba(255,${g},${b},${side})`);
        grad.addColorStop(1, `rgba(255,${g},${b},0)`);
        ctx.strokeStyle = grad;
        ctx.lineWidth = strand.width;
        ctx.stroke();
      }
      ctx.globalCompositeOperation = "source-over";
    };

    const measure = () => {
      const rect = host.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const anchor = document.querySelector<HTMLElement>(anchorSelector);
      const a = anchor?.getBoundingClientRect();
      centerY = a && a.height ? a.top - rect.top + a.height * p.anchorAt : height * 0.5;
      maxAmp = p.amplitude(width);
      if (!frame) draw(0);
    };

    const resting = () => restAfterMs !== undefined && performance.now() - spokeAt > restAfterMs;
    const tick = (now: number) => {
      frame = 0;
      const dt = last ? Math.min(50, now - last) / 1000 : 0;
      last = now;
      draw(dt);
      if (resting() && words.length === 0) return;
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (frame || reduce || !visible || document.hidden) return;
      last = 0;
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };

    speakRef.current = () => {
      measure();
      spokeAt = performance.now();
      start();
    };
    if (handle) {
      handle.current = {
        pulse: (clientX: number) => {
          if (reduce) return;
          words.push({ x: clientX - host.getBoundingClientRect().left, born: time });
          if (words.length > 5) words.shift();
          spokeAt = performance.now();
          start();
        },
      };
    }

    const onVisibility = () => {
      if (document.hidden) stop();
      else if (!resting()) start();
    };
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    const anchor = document.querySelector<HTMLElement>(anchorSelector);
    if (anchor) resize.observe(anchor);
    const view = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      if (!visible) stop();
      else if (!resting()) start();
    });
    view.observe(host);
    document.addEventListener("visibilitychange", onVisibility);
    measure();
    // Re-measure once the title's font has loaded, so the strands sit on it.
    document.fonts?.ready.then(measure).catch(() => {});
    start();

    return () => {
      stop();
      speakRef.current = () => {};
      if (handle) handle.current = null;
      resize.disconnect();
      view.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // A mounted field keeps its options (a page passes constants).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A step change: re-measure the new title and speak again.
  const firstKey = useRef(true);
  useEffect(() => {
    if (firstKey.current) {
      firstKey.current = false;
      return;
    }
    speakRef.current();
  }, [speakKey]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 h-full w-full", className)}
    />
  );
}
