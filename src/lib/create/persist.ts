// What the create flow keeps on the phone between screens and app restarts (spec S1-e, S5-j, S5-k,
// S11, S16 and 5.10). Every read and write is wrapped: storage can be blocked or full, and the flow
// then simply starts fresh. The pending pick and the saved caption name the creator who left them
// and come back only for that creator; sign-out clears them (clearCreateSession).
import type { CollabContext, CreateMe, Draft, Intent, PostKind } from "@/components/create/types";
import { asTopic, readLastTopic, topicDefault } from "./postFields";

/** sessionStorage: a picker or camera is open (S1-e recovery after Android closes the app). */
export const PENDING_KEY = "sokosauti.create.pending";
/** sessionStorage: the caption and settings of the composer, saved 300 ms after each edit. */
export const DRAFT_KEY = "sokosauti.create.draft.v1";
/** localStorage: "Wait for Wi-Fi", as last chosen. */
export const WIFI_ONLY_KEY = "sokosauti.create.wifiOnly";
/** localStorage: the first-post acknowledgement was accepted. */
export const ACK_KEY = "sokosauti.create.ack.v1";
/** sessionStorage: the post that just went live, for JustPosted on home. */
export const JUST_POSTED_KEY = "sokosauti.create.justPosted";
/** localStorage prefix: when the rate nudge was last shown for a kind. */
export const NUDGE_KEY_PREFIX = "sokosauti.create.nudge.";
/** localStorage: when this phone's last post went live (the own-mode normaliser waits 10 minutes). */
export const LAST_LIVE_KEY = "sokosauti.create.lastLive";

/** A pending pick older than this is ignored (S1-e). */
export const PENDING_MAX_AGE_MS = 10 * 60 * 1000;
/** A saved caption older than this is not restored (S5-k). */
export const DRAFT_MAX_AGE_MS = 30 * 60 * 1000;
/** JustPosted disappears after this long (S16). */
export const JUST_POSTED_MAX_AGE_MS = 15 * 60 * 1000;
/** The rate nudge shows at most once per kind in this long (S16). */
export const NUDGE_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

function readJson<T>(store: () => Storage, key: string): T | null {
  try {
    const raw = store().getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(store: () => Storage, key: string, value: unknown): void {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: nothing is kept.
  }
}

const session = () => sessionStorage;
const local = () => localStorage;

/** A picker or camera that was open, and the signed-in creator who opened it (null: nobody). */
export type PendingPick = { intent: Intent; bookingId?: string; at: number; owner?: string | null };

/** Marks a picker as open for `owner` (null clears it). */
export function writePending(
  value: { intent: Intent; bookingId?: string } | null,
  now = Date.now(),
  owner: string | null = null,
) {
  writeJson(session, PENDING_KEY, value ? { ...value, at: now, owner } : null);
}

/**
 * The pick `owner` had open when Android closed the app, if it was less than 10 minutes ago, and
 * clears it. AppShell asks once on mount: a result opens the launcher with its recovery banner.
 */
export function takePending(now = Date.now(), owner: string | null = null): PendingPick | null {
  const p = readJson<PendingPick>(session, PENDING_KEY);
  writeJson(session, PENDING_KEY, null);
  if (!p || typeof p.at !== "number" || now - p.at > PENDING_MAX_AGE_MS) return null;
  if ((p.owner ?? null) !== owner) return null;
  return p;
}

/** The recovery banner for a pending pick: the camera one after Record or Take photo. */
export function recoveryBanner(p: PendingPick): "camera" | "picker" {
  return p.intent === "record" || p.intent === "photo" ? "camera" : "picker";
}

/** The composer's saved caption and settings (5.10). */
export type SavedDraft = {
  caption: string;
  topic: string | null;
  location: string | null;
  paid: { on: boolean; brand: string };
  intent: Intent;
  bookingId: string | null;
  at: number;
  /** The signed-in creator who wrote it (null: nobody). */
  owner?: string | null;
};

/**
 * Saves `owner`'s caption and settings (call 300 ms after each edit, never only on `pagehide`).
 */
export function saveDraftFields(draft: Draft, now = Date.now(), owner: string | null = null): void {
  const saved: SavedDraft = {
    caption: draft.caption,
    topic: draft.topic,
    location: draft.location,
    paid: draft.collab ? { on: false, brand: "" } : draft.paid,
    intent: draft.intent,
    bookingId: draft.collab?.bookingId ?? null,
    at: now,
    owner,
  };
  writeJson(session, DRAFT_KEY, saved);
}

/** Forgets the saved caption (on discard, and when the post goes live). */
export function clearSavedDraft(): void {
  writeJson(session, DRAFT_KEY, null);
}

/** Sign-out: the creator's saved caption, pending pick and JustPosted go with them. */
export function clearCreateSession(): void {
  writeJson(session, DRAFT_KEY, null);
  writeJson(session, PENDING_KEY, null);
  writeJson(session, JUST_POSTED_KEY, null);
}

/**
 * The saved caption and settings for `owner`'s new composer: theirs, under 30 minutes old and for
 * the same booking (or both for no booking). Matching the booking keeps a brand caption out of a
 * personal post; the intent may differ (a camera round trip comes back through Upload).
 */
export function readSavedDraft(
  bookingId: string | null,
  now = Date.now(),
  owner: string | null = null,
): Omit<SavedDraft, "at"> | null {
  const d = readJson<SavedDraft>(session, DRAFT_KEY);
  if (!d || typeof d.at !== "number" || now - d.at > DRAFT_MAX_AGE_MS) return null;
  if ((d.owner ?? null) !== owner) return null;
  if ((d.bookingId ?? null) !== bookingId) return null;
  if (typeof d.caption !== "string") return null;
  const hasSomething = d.caption.trim() !== "" || !!d.location || !!d.paid?.on;
  return hasSomething ? d : null;
}

/** "Wait for Wi-Fi", as last chosen on this phone (S5-j). */
export function readWifiOnly(): boolean {
  try {
    return localStorage.getItem(WIFI_ONLY_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveWifiOnly(on: boolean): void {
  try {
    localStorage.setItem(WIFI_ONLY_KEY, on ? "1" : "0");
  } catch {
    // Storage blocked: the switch starts off next time.
  }
}

/** Whether the first-post acknowledgement is still owed (S11). If storage fails, it is shown. */
export function needsFirstPostAck(me: Pick<CreateMe, "postCount">): boolean {
  if (me.postCount > 0) return false;
  try {
    return localStorage.getItem(ACK_KEY) !== "1";
  } catch {
    return true;
  }
}

export function saveFirstPostAck(): void {
  try {
    localStorage.setItem(ACK_KEY, "1");
  } catch {
    // Storage blocked: the acknowledgement shows again next time.
  }
}

/** The post that just went live (S16-a). */
export type JustPosted = { id: string; at: number; kind: PostKind; topic: string | null };

export function writeJustPosted(value: JustPosted | null): void {
  writeJson(session, JUST_POSTED_KEY, value);
}

/** The post that just went live, while it is under 15 minutes old. */
export function readJustPosted(now = Date.now()): JustPosted | null {
  const j = readJson<JustPosted>(session, JUST_POSTED_KEY);
  if (!j || typeof j.at !== "number" || now - j.at > JUST_POSTED_MAX_AGE_MS) return null;
  return j;
}

/** A post went live on this phone (create-v3 4 item 2: the own-mode normaliser waits after it). */
export function writeLastLive(now = Date.now()): void {
  writeJson(local, LAST_LIVE_KEY, now);
}

/** When this phone's last post went live, or null (none, or storage blocked). */
export function readLastLive(): number | null {
  const at = readJson<number>(local, LAST_LIVE_KEY);
  return typeof at === "number" && Number.isFinite(at) ? at : null;
}

/** Whether the rate nudge may show for this kind (not shown for it in the last 7 days). */
export function nudgeDue(kind: PostKind, now = Date.now()): boolean {
  const at = readJson<number>(local, NUDGE_KEY_PREFIX + kind);
  return typeof at !== "number" || now - at > NUDGE_EVERY_MS;
}

export function markNudgeShown(kind: PostKind, now = Date.now()): void {
  writeJson(local, NUDGE_KEY_PREFIX + kind, now);
}

/** What a new draft starts from: its id and the creator's saved preferences. */
export type DraftSeed = {
  /** crypto.randomUUID(). */
  id: string;
  /** The default topic (last used on this phone, else the niche's), or a restored one. */
  topic: string | null;
  /** Wait for Wi-Fi, as last chosen on this phone. */
  waitForWifi: boolean;
  /** A caption and settings restored from the saved draft (S5-k). */
  caption?: string;
  location?: string | null;
  paid?: { on: boolean; brand: string };
  restored?: boolean;
};

/** A new client post id: a v4 UUID. */
export function newPostId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * The seed for a new draft (4.6 and S5-k): a fresh id, the default topic, the remembered Wi-Fi
 * choice, and the creator's saved caption and settings when they are fresh and for the same
 * booking.
 */
export function draftSeed(input: {
  me: Pick<CreateMe, "niche"> & { id?: string };
  collab: CollabContext | null;
  now?: number;
}): DraftSeed {
  const topic = topicDefault({ lastUsed: readLastTopic(), niche: input.me.niche });
  const seed: DraftSeed = { id: newPostId(), topic, waitForWifi: readWifiOnly() };
  const saved = readSavedDraft(input.collab?.bookingId ?? null, input.now, input.me.id ?? null);
  if (!saved) return seed;
  return {
    ...seed,
    topic: saved.topic === null ? null : (asTopic(saved.topic) ?? topic),
    caption: saved.caption,
    location: saved.location,
    paid: input.collab ? undefined : saved.paid,
    restored: true,
  };
}
