// The story viewer's lane (creators-social SPEC §8.2): one segment per story, drawn on one small
// canvas. Done = a 92 % white line; still to come = 32 % white; the story playing now = the brand's
// voice: an orange wave (with a thin 55 % white second strand) that speaks its way across its
// segment, quiet at its start and at its moving head, and a glowing head dot. Held or paused the
// wave eases flat (`amp` → 0) and the head stays; with reduced motion it is a flat orange fill that
// still advances (it is information).

export type LaneState = {
  /** Stories in this person's lane. */
  count: number;
  /** The one playing now. */
  index: number;
  /** How far it has played, 0 to 1. */
  f: number;
  /** The wave's strength, 0 (flat) to 1 (speaking). */
  amp: number;
  /** Seconds, for the wave's phase. */
  t: number;
};

const ORANGE = "#FF7527";
const HEAD = "#FFB27A";
const DONE = "rgba(255,255,255,.92)";
const LATER = "rgba(255,255,255,.32)";
const STRAND = "rgba(255,255,255,.55)";
const GAP = 4;
const AMPLITUDE = 3.4;

const smooth = (e0: number, e1: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return k * k * (3 - 2 * k);
};

/** Draws the lane at the canvas's CSS size (device pixels at most 2×). */
export function drawLane(canvas: HTMLCanvasElement | null, s: LaneState) {
  if (!canvas || s.count < 1) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, 2);
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = "round";
  const mid = h / 2;
  const sw = (w - GAP * (s.count - 1)) / s.count;
  const line = (a: number, b: number, color: string, width: number) => {
    ctx.beginPath();
    ctx.moveTo(a + 1, mid);
    ctx.lineTo(Math.max(a + 1, b - 1), mid);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  for (let k = 0; k < s.count; k++) {
    const x0 = k * (sw + GAP);
    const x1 = x0 + sw;
    if (k !== s.index) {
      line(x0, x1, k < s.index ? DONE : LATER, 2.5);
      continue;
    }
    const head = x0 + Math.max(0.03, Math.min(1, s.f)) * sw;
    line(head, x1 + 1, LATER, 2.5);
    const a = AMPLITUDE * Math.max(0, Math.min(1, s.amp));
    if (a < 0.05) {
      line(x0, head + 1, ORANGE, 2.8);
    } else {
      const wave = (phase: number, k1: number, k2: number, color: string, width: number) => {
        ctx.beginPath();
        for (let x = x0 + 1; x <= head; x += 1) {
          const env = smooth(x0, x0 + 10, x) * (0.35 + 0.65 * smooth(head, head - 18, x));
          const y =
            mid +
            a *
              env *
              (Math.sin(x * k1 + s.t * 7 + phase) * 0.65 +
                Math.sin(x * k2 - s.t * 4.3 + phase) * 0.35);
          if (x === x0 + 1) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      };
      wave(1.3, 0.31, 0.83, STRAND, 1.1);
      wave(0, 0.42, 0.19, ORANGE, 2.6);
    }
    ctx.save();
    ctx.shadowColor = "rgba(255,117,39,.9)";
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(head, mid, 2.8, 0, Math.PI * 2);
    ctx.fillStyle = HEAD;
    ctx.fill();
    ctx.restore();
  }
}
