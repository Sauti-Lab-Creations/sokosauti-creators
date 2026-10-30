// Shared fakes for the create-flow tests: picked media, drafts, bookings and the creator. Node has
// File and Blob, so the media objects are real; their object URLs are plain strings.
import type {
  CollabContext,
  CreateMe,
  Draft,
  PickedPhoto,
  PickedVideo,
} from "../../src/components/create/types";
import type { DraftSeed } from "../../src/lib/create/persist";
import type { Inspected } from "../../src/lib/create/inspect";

let n = 0;

export function photo(over: Partial<PickedPhoto> = {}): PickedPhoto {
  const key = over.key ?? `p${++n}`;
  return {
    type: "photo",
    key,
    file: new File([new Uint8Array(2048)], `${key}.jpg`, { type: "image/jpeg" }),
    mime: "image/jpeg",
    bytes: 2048,
    width: 3024,
    height: 4032,
    previewUrl: `blob:preview-${key}`,
    gif: false,
    ...over,
  };
}

export function video(over: Partial<PickedVideo> = {}): PickedVideo {
  const key = over.key ?? `v${++n}`;
  return {
    type: "video",
    key,
    file: new File([new Uint8Array(4096)], `${key}.mp4`, { type: "video/mp4" }),
    mime: "video/mp4",
    bytes: 4096,
    width: 1080,
    height: 1920,
    duration: 47,
    previewable: true,
    url: `blob:video-${key}`,
    ...over,
  };
}

export const okPhoto = (over: Partial<PickedPhoto> = {}): Inspected => ({
  ok: true,
  media: photo(over),
});
export const okVideo = (over: Partial<PickedVideo> = {}): Inspected => ({
  ok: true,
  media: video(over),
});

export function collab(over: Partial<CollabContext> = {}): CollabContext {
  return {
    bookingId: "5a000001-1d2e-4c3b-9a8f-000000000001",
    campaignCode: "SS-5A000001",
    brandName: "Safaricom",
    contentType: "reel",
    allowedTypes: ["Reel"],
    ...over,
  };
}

export const ME: CreateMe = {
  id: "00000000-0000-4000-8000-0000000000aa",
  displayName: "Amina Wanjiru",
  handle: "amina",
  niche: "Comedy",
  city: "Nairobi",
  isPremium: true,
  postCount: 12,
};

export const SEED: DraftSeed = {
  id: "0b0b0b0b-0000-4000-8000-000000000001",
  topic: "Comedy",
  waitForWifi: false,
};

export function draft(over: Partial<Draft> = {}): Draft {
  return {
    id: SEED.id,
    intent: "upload",
    kind: "Photo",
    media: [photo()],
    aspect: "4:5",
    crops: {},
    coverAt: null,
    coverBlob: null,
    caption: "",
    topic: null,
    location: null,
    paid: { on: false, brand: "" },
    waitForWifi: false,
    collab: null,
    contentType: null,
    preflight: "unknown",
    notes: [],
    dirty: false,
    fromCamera: false,
    restored: false,
    ...over,
  };
}
