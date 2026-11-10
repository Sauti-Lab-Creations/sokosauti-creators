import { useEffect, useMemo, useRef, useState } from "react";
import {
  X, ArrowLeft, ChevronDown, ChevronRight, Loader2, Upload, Pencil,
  Globe2, AlignLeft, MapPin, DollarSign, Image as ImageIcon, Plus, Briefcase, Lock,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { createPost, myProfile } from "@/lib/posts.functions";
import { CATEGORIES, INDUSTRIES } from "@/lib/creator-data";
import { shouldTranscode, transcodeToMp4 } from "@/lib/transcode-video";
import { captureVideoPoster } from "@/lib/capture-video-poster";
import { moderateText } from "@/lib/moderation";
import { publishDeliverable } from "@/lib/collab.functions";
import { validateUploadedMedia } from "@/lib/mediaValidation.functions";
import { UserFacingError, userFacingMessage } from "@/lib/userFacingError";
import { kindLabel, kindNoun, kindPlural } from "@/lib/vocabulary";
import type { CollabContext } from "./create/types";
import { uploadType } from "@/lib/media/uploadType";

const MEDIA_EXT_ALLOW = new Set([
  "jpg", "jpeg", "png", "gif", "webp", "heic", "heif",
  "mp4", "m4v", "mov", "webm",
]);
const MEDIA_MIME_ALLOW = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif",
  "video/mp4", "video/quicktime", "video/webm",
]);

// The booking context lives with the create flow now; re-exported so src/lib/collab/model.ts and
// older imports keep working.
export type { CollabContext } from "./create/types";

type PostType = "Video" | "Reel" | "Photo" | "Post";
type Visibility = "Public" | "Subscribers" | "Private";

// The rollback sheet (CREATE_V2 off) names kinds with src/lib/vocabulary.ts too: stored Reel is a
// "Video" on Home, stored Video a "Reel" in the Reels tab. Storage is unchanged.
const TABS: { v: PostType; label: string }[] = [
  { v: "Reel", label: kindLabel("Reel") },
  { v: "Video", label: kindLabel("Video") },
  { v: "Photo", label: kindLabel("Photo") },
  { v: "Post", label: kindLabel("Post") },
];

const ACCEPT: Record<PostType, string> = {
  Video: "video/*,.mov,.mkv,.avi,.3gp,.flv,.wmv,.ts,.mts,.m2ts,.hevc",
  Reel: "video/*,.mov,.mkv,.avi,.3gp,.flv,.wmv,.ts,.mts,.m2ts,.hevc",
  Photo: "image/*",
  Post: "image/*",
};

type Picked = {
  file: File;
  url: string;
  kind: "video" | "image";
  duration?: number;
};

export function CreatePostSheet({ open, onClose, collab }: { open: boolean; onClose: () => void; collab?: CollabContext }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const collabDefaultType: PostType = collab
    ? (collab.contentType === "reel" ? "Reel"
      : collab.contentType === "video" ? "Video"
      : collab.contentType === "post" ? "Post"
      : "Photo")
    : "Reel";

  const [step, setStep] = useState<"pick" | "details">("pick");
  const [type, setType] = useState<PostType>(collabDefaultType);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [caption, setCaption] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("Public");
  const [category, setCategory] = useState("Fashion");
  const [industry, setIndustry] = useState("Fashion");
  const [location, setLocation] = useState("");
  const [paidBrand, setPaidBrand] = useState(collab?.brandName ?? "");
  const [isHd, setIsHd] = useState(false);
  const [showDesc, setShowDesc] = useState(false);
  const [showPaid, setShowPaid] = useState(!!collab);
  const [transcodePct, setTranscodePct] = useState<number | null>(null);

  const visibleTabs = useMemo(
    () => collab?.allowedTypes?.length ? TABS.filter((t) => collab.allowedTypes!.includes(t.v)) : TABS,
    [collab],
  );

  const inputRef = useRef<HTMLInputElement | null>(null);
  const createFn = useServerFn(createPost);
  const publishFn = useServerFn(publishDeliverable);
  const profileFn = useServerFn(myProfile);
  const profileQ = useQuery({
    queryKey: ["my-profile-mini"],
    queryFn: () => profileFn(),
    enabled: !!user && open,
  });

  const reset = () => {
    picked.forEach((p) => URL.revokeObjectURL(p.url));
    setStep("pick"); setType(collabDefaultType); setPicked([]);
    setCaption(""); setVisibility("Public"); setLocation("");
    setPaidBrand(collab?.brandName ?? "");
    setIsHd(false); setShowDesc(false); setShowPaid(!!collab); setTranscodePct(null);
  };
  const close = () => { reset(); onClose(); };

  useEffect(() => () => picked.forEach((p) => URL.revokeObjectURL(p.url)), [picked]);

  const openPicker = () => inputRef.current?.click();

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const arr = Array.from(files);
    const allowMulti = type === "Photo" || type === "Post";
    const list = allowMulti ? arr.slice(0, 10) : arr.slice(0, 1);
    const next: Picked[] = await Promise.all(list.map(async (f) => {
      const url = URL.createObjectURL(f);
      const kind: "video" | "image" = f.type.startsWith("video") ? "video" : "image";
      let duration: number | undefined;
      if (kind === "video") {
        try {
          duration = await new Promise<number>((res, rej) => {
            const v = document.createElement("video");
            v.preload = "metadata";
            v.onloadedmetadata = () => res(v.duration);
            v.onerror = () => rej(new Error("metadata"));
            v.src = url;
          });
        } catch { /* noop */ }
      }
      return { file: f, url, kind, duration };
    }));
    setPicked(next);
    setStep("details");
  };

  const removePicked = (idx: number) => {
    setPicked((cur) => {
      const copy = [...cur];
      const [r] = copy.splice(idx, 1);
      if (r) URL.revokeObjectURL(r.url);
      return copy;
    });
  };

  const mut = useMutation({
    mutationFn: async () => {
      if (!user) throw new UserFacingError("Sign in required", "session");
      const requiresMedia = type !== "Post";
      if (requiresMedia && picked.length === 0) throw new UserFacingError("Pick a file", "invalid");
      if (!caption.trim() && type === "Post" && picked.length === 0)
        throw new UserFacingError("Write something", "invalid");
      // No caption: the kind's word as people read it (stored Reel is a "Video"), never the stored value.
      const title = caption.trim().split("\n")[0]?.slice(0, 140) || `${kindLabel(type)} by you`;
      // Sexual/adult words are scrubbed silently on the server — no user prompt.
      // We still fail fast on links here so the user sees the reason instantly.
      const mod = moderateText(title, caption, paidBrand);
      if (!mod.ok) throw new UserFacingError(mod.reason, "invalid");

      const uploadOne = async (f: File, kind: "cover" | "media" | "slide") => {
        const rawExt = (f.name.split(".").pop() || "").toLowerCase();
        if (!MEDIA_EXT_ALLOW.has(rawExt) || (f.type && !MEDIA_MIME_ALLOW.has(f.type))) {
          throw new UserFacingError(
            "Only JPEG, PNG, GIF, WebP, HEIC images or MP4/MOV/WebM videos are allowed.",
            "invalid",
          );
        }
        const ext = rawExt === "jpeg" ? "jpg" : rawExt;
        const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${kind}.${ext}`;
        const { error } = await supabase.storage.from("creator-media").upload(path, f, { upsert: false, contentType: uploadType(f) });
        if (error) throw error;
        await validateUploadedMedia({ data: { path } });
        return path;
      };

      const dbType: "Photo" | "Video" | "Reel" | "Write" =
        type === "Post" ? (picked.length ? "Photo" : "Write") :
        type === "Photo" ? "Photo" : type === "Reel" ? "Reel" : "Video";

      let cover_url = ""; let media_url: string | null = null; let slides: string[] = [];
      let videoNormalized = true;

      if (picked.length > 0) {
        if (dbType === "Reel" || dbType === "Video") {
          let mediaFile = picked[0].file;
          videoNormalized = false;
          if (mediaFile.size > 2 * 1024 * 1024 * 1024)
            throw new UserFacingError("Video must be under 2 GB", "too_large");
          if (shouldTranscode(mediaFile)) {
            setTranscodePct(0);
            try {
              mediaFile = await transcodeToMp4(mediaFile, (p) => setTranscodePct(Math.round(p * 100)));
              videoNormalized = true;
            }
            catch { toast.message("Couldn't optimize now — we'll smooth it in the background."); }
            finally { setTranscodePct(null); }
          }
          const mediaPath = await uploadOne(mediaFile, "media");
          let poster: File | null = null;
          try { poster = await captureVideoPoster(mediaFile); } catch { /* noop */ }
          cover_url = poster ? await uploadOne(poster, "cover") : mediaPath;
          media_url = mediaPath;
        } else {
          const paths = await Promise.all(picked.map((p, i) => uploadOne(p.file, i === 0 ? "cover" : "slide")));
          cover_url = paths[0];
          if (paths.length > 1) slides = paths;
        }
      } else {
        // Text-only Post → use a tiny svg placeholder? require client-side fallback.
        throw new UserFacingError("Add an image to share your post", "invalid");
      }

      const created = await createFn({
        data: {
          // A booked post: the server checks the booking with SokoSauti and adds the verified label.
          ...(collab ? { booking_id: collab.bookingId, content_type: collab.contentType } : {}),
          type: dbType,
          title,
          caption,
          category,
          industry,
          is_hd: isHd,
          cover_url,
          media_url,
          trailer_url: media_url,
          slides,
          collab_brand: paidBrand || null,
          // Only mark video as normalized after the CFR-30 optimizer succeeds.
          // If it fails, the background worker picks it up later instead of
          // letting a VFR speed-ramped edit stay permanently laggy.
          video_normalized: (dbType === "Video" || dbType === "Reel") ? videoNormalized : true,
        },
      });

      // If this is a collab deliverable, also notify the brand side via the relay.
      if (collab) {
        const deliverableType = collab.contentType;
        const primaryPath = (dbType === "Reel" || dbType === "Video") ? (media_url ?? cover_url) : cover_url;
        const { data: pub } = supabase.storage.from("creator-media").getPublicUrl(primaryPath);
        const { data: thumb } = supabase.storage.from("creator-media").getPublicUrl(cover_url);
        try {
          await publishFn({
            data: {
              booking_id: collab.bookingId,
              post_id: created.id,
              content_type: deliverableType,
              media_url: pub.publicUrl,
              thumbnail_url: thumb.publicUrl,
              caption: caption || undefined,
              title,
            },
          });
        } catch (e) {
          // Post is live on creators.sokosauti.com; brand notification failed — surface but don't roll back.
          console.error("[create] brand delivery failed", e);
          toast.error(
            "Posted, but the brand wasn't updated yet. Try again from Collabs in a few minutes.",
          );
        }
      }
    },
    onSuccess: () => {
      toast.success(collab ? `Published to brand · ${collab.campaignCode}` : "Published");
      qc.invalidateQueries({ queryKey: ["posts"] });
      qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
      close();
    },
    onError: (e: unknown) => toast.error(userFacingMessage(e, "Couldn't publish. Try again.")),
  });

  if (!open) return null;

  if (!user) {
    return (
      <Shell onClose={close}>
        <Header title="Create" onClose={close} />
        <div className="px-5 pb-8 pt-2">
          <p className="text-sm text-muted-foreground">Create a creator account to upload videos, reels, photos and posts.</p>
          <button
            onClick={() => { onClose(); navigate({ to: "/auth" }); }}
            className="mt-4 w-full rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground"
          >
            Sign in / Sign up
          </button>
        </div>
      </Shell>
    );
  }

  // ---------------- STEP 1: PICK ----------------
  if (step === "pick") {
    const isMedia = type !== "Post";
    return (
      <Shell onClose={close}>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT[type]}
          multiple={type === "Photo" || type === "Post"}
          hidden
          onChange={(e) => onFiles(e.target.files)}
        />
        <div className="flex items-center justify-between px-4 pt-4">
          <button onClick={close} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated">
            <X className="h-4 w-4" />
          </button>
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <span>{kindPlural(type)}</span>
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          </div>
          <span className="h-9 w-9" />
        </div>

        <div className="flex-1 overflow-hidden px-1 pt-4">
          <button
            onClick={openPicker}
            className="grid h-full min-h-[55vh] w-full place-items-center rounded-2xl border border-dashed border-border bg-surface-elevated text-center"
          >
            <div className="flex flex-col items-center gap-3 px-6">
              <span className="grid h-16 w-16 place-items-center rounded-2xl bg-primary/15 text-primary">
                {isMedia ? <ImageIcon className="h-8 w-8" /> : <AlignLeft className="h-8 w-8" />}
              </span>
              <span className="font-display text-lg font-bold">
                Allow SokoSauti to access your gallery
              </span>
              <span className="text-xs text-muted-foreground">
                {type === "Reel" && `Pick a video from your device for your ${kindNoun("Reel")}.`}
                {type === "Video" && `Pick a video from your device for your ${kindNoun("Video")}.`}
                {type === "Photo" && "Pick up to 10 photos for a slide post."}
                {type === "Post" && "Pick a photo to start a caption contest."}
              </span>
              <span className="mt-2 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-xs font-semibold text-primary-foreground">
                <Plus className="h-4 w-4" /> Open gallery
              </span>
            </div>
          </button>
        </div>

        <div className="px-4 pb-6 pt-4">
          {collab && (
            <div className="mx-auto mb-3 flex w-full max-w-sm items-center gap-2 rounded-2xl bg-primary/10 px-3 py-2 text-xs text-primary">
              <Briefcase className="h-4 w-4" />
              <span className="flex-1 truncate">
                Collab · <span className="font-semibold">{collab.brandName}</span>
              </span>
              <span className="font-mono text-[10px] opacity-80">{collab.campaignCode}</span>
            </div>
          )}
          <div className="mx-auto flex w-full max-w-sm items-center justify-between rounded-full bg-surface-elevated p-1">
            {visibleTabs.map((t) => (
              <button
                key={t.v}
                onClick={() => setType(t.v)}
                className={`flex-1 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  type === t.v ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </Shell>
    );
  }

  // ---------------- STEP 2: DETAILS ----------------
  const first = picked[0];
  const isVideo = first?.kind === "video";
  const isPostText = type === "Post";
  const profile: any = profileQ.data?.profile;
  const handle = profile?.handle ?? user.email?.split("@")[0] ?? "you";
  const displayName = profile?.display_name ?? handle;
  const avatar = profile?.avatar_url ?? null;

  return (
    <Shell onClose={close}>
      <div className="flex items-center justify-between px-4 pt-4">
        <button onClick={() => setStep("pick")} aria-label="Back" className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h2 className="font-display text-base font-bold">
          {isPostText ? "Create post" : "Add details"}
        </h2>
        <button
          disabled={mut.isPending}
          onClick={() => mut.mutate()}
          className="rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          {mut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : (isPostText ? "Post" : "Publish")}
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-6 pt-4">
        {/* Media preview row */}
        {first && (
          <div className={isPostText ? "" : "flex gap-3"}>
            <div className="relative shrink-0">
              {isVideo ? (
                <div className="relative h-28 w-20 overflow-hidden rounded-xl bg-black">
                  <video src={first.url} className="h-full w-full object-cover" muted playsInline />
                  {first.duration ? (
                    <span className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {fmtDur(first.duration)}
                    </span>
                  ) : null}
                  <span className="absolute left-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60">
                    <Pencil className="h-3 w-3 text-white" />
                  </span>
                </div>
              ) : (
                <div className="relative h-28 w-28 overflow-hidden rounded-xl bg-black">
                  <img src={first.url} alt="" className="h-full w-full object-cover" />
                </div>
              )}
            </div>
            {!isPostText && (
              <div className="min-w-0 flex-1">
                <textarea
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  rows={4}
                  maxLength={2000}
                  placeholder={isVideo ? "Caption your video…" : "Caption your photo…"}
                  className="h-28 w-full resize-none rounded-xl bg-surface-elevated px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            )}
          </div>
        )}

        {/* Post text-mode caption */}
        {isPostText && (
          <>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={4}
              maxLength={2000}
              placeholder="Share an image to start a caption contest"
              className="min-h-28 w-full resize-none rounded-xl bg-surface-elevated px-3 py-3 text-sm outline-none focus:ring-2 focus:ring-primary"
            />
            {picked.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {picked.map((p, i) => (
                  <div key={i} className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg">
                    <img src={p.url} alt="" className="h-full w-full object-cover" />
                    <button
                      onClick={() => removePicked(i)}
                      className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* Profile row */}
        <div className="flex items-center gap-3 border-t border-border pt-4">
          {avatar ? (
            <img src={avatar} alt="" className="h-10 w-10 rounded-full object-cover" />
          ) : (
            <div className="grid h-10 w-10 place-items-center rounded-full bg-primary/20 text-sm font-bold text-primary">
              {displayName.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{displayName}</div>
            <div className="truncate text-xs text-muted-foreground">@{handle}</div>
          </div>
        </div>

        {/* Visibility */}
        <Row icon={<Globe2 className="h-5 w-5" />} label="Visibility" value={visibility}>
          <select
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as Visibility)}
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label="Visibility"
          >
            <option value="Public">Public</option>
            <option value="Subscribers">Subscribers only</option>
            <option value="Private">Private</option>
          </select>
        </Row>

        {/* Description toggle */}
        <button
          onClick={() => setShowDesc((s) => !s)}
          className="flex w-full items-center gap-3 py-2 text-left"
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated text-foreground"><AlignLeft className="h-5 w-5" /></span>
          <span className="flex-1 text-sm font-medium">Add description</span>
          <ChevronRight className={`h-4 w-4 text-muted-foreground transition ${showDesc ? "rotate-90" : ""}`} />
        </button>
        {showDesc && (
          <div className="space-y-2 pl-12">
            <select
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary"
            >
              {INDUSTRIES.map((c) => <option key={c} value={c}>Industry · {c}</option>)}
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary"
            >
              {CATEGORIES.filter((c) => c !== "All").map((c) => <option key={c} value={c}>Category · {c}</option>)}
            </select>
            <label className="flex items-center justify-between gap-3 rounded-xl bg-surface-elevated px-3 py-3">
              <span className="text-sm">4K / HD quality boost</span>
              <input type="checkbox" checked={isHd} onChange={(e) => setIsHd(e.target.checked)} className="h-5 w-5 accent-primary" />
            </label>
          </div>
        )}

        {/* Location */}
        <Row icon={<MapPin className="h-5 w-5" />} label="Location" value={location || "Add"}>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            maxLength={80}
            placeholder="Nairobi, Kenya"
            className="absolute inset-0 bg-transparent px-12 text-right text-xs outline-none"
            aria-label="Location"
          />
        </Row>

        {/* Paid promotion */}
        <button
          onClick={() => setShowPaid((s) => !s)}
          className="flex w-full items-center gap-3 py-2 text-left"
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated"><DollarSign className="h-5 w-5" /></span>
          <span className="flex-1 text-sm font-medium">Brand deal</span>
          <ChevronRight className={`h-4 w-4 text-muted-foreground transition ${showPaid ? "rotate-90" : ""}`} />
        </button>
        {showPaid && (
          <div className="space-y-2 pl-12">
            {collab && (
              <div className="rounded-xl bg-primary/10 px-3 py-2 text-[11px] text-primary">
                Paid partnership · Booked on SokoSauti · campaign{" "}
                <span className="font-mono font-semibold">{collab.campaignCode}</span>
              </div>
            )}
            <div className="relative">
              <input
                value={paidBrand}
                onChange={(e) => !collab && setPaidBrand(e.target.value)}
                readOnly={!!collab}
                maxLength={80}
                placeholder="Brand name (if a brand paid you)"
                className={`w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary ${collab ? "pr-9 opacity-90" : ""}`}
              />
              {collab && <Lock className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />}
            </div>
          </div>
        )}

        <button
          disabled={mut.isPending}
          onClick={() => mut.mutate()}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-foreground py-3.5 text-sm font-semibold text-background disabled:opacity-50"
        >
          {mut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {transcodePct !== null
            ? `Optimizing… ${transcodePct}%`
            : mut.isPending ? "Publishing…" : isPostText ? "Publish post" : isVideo ? "Publish video" : "Publish photo"}
        </button>
        <p className="pb-2 text-center text-[10px] text-muted-foreground">
          No sexual, nude or adult content. Posts that break our guidelines are removed.
        </p>
      </div>
    </Shell>
  );
}

function fmtDur(s: number) {
  if (!isFinite(s) || s <= 0) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r.toString().padStart(2, "0")}`;
}

function Shell({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[94vh] w-full max-w-[480px] flex-col overflow-hidden rounded-t-3xl bg-background shadow-glow sm:h-[88vh] sm:rounded-3xl"
      >
        {children}
      </div>
    </div>
  );
}

function Header({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between px-4 pt-4">
      <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated">
        <X className="h-4 w-4" />
      </button>
      <h2 className="font-display text-base font-bold">{title}</h2>
      <span className="h-9 w-9" />
    </div>
  );
}

function Row({
  icon, label, value, children,
}: { icon: React.ReactNode; label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="relative flex items-center gap-3 rounded-xl px-1 py-2">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated">{icon}</span>
      <span className="flex-1 text-sm font-medium">{label}</span>
      <span className="truncate pr-5 text-right text-xs text-muted-foreground">{value}</span>
      <ChevronRight className="absolute right-1 h-4 w-4 text-muted-foreground" />
      {children}
    </div>
  );
}
