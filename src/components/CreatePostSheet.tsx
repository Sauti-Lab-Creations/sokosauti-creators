import { useState } from "react";
import { X, Film, Video as VideoIcon, Image as ImageIcon, PenLine, Loader2, Upload } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { createPost } from "@/lib/posts.functions";
import { CATEGORIES, INDUSTRIES } from "@/lib/creator-data";
import { shouldTranscode, transcodeToMp4 } from "@/lib/transcode-video";
import { captureVideoPoster } from "@/lib/capture-video-poster";
import { moderateText } from "@/lib/moderation";

type PostType = "Photo" | "Video" | "Reel" | "Write";

const TYPE_OPTS: { v: PostType; label: string; icon: typeof Film; bg: string; accept: string }[] = [
  { v: "Photo", label: "Photo", icon: ImageIcon, bg: "bg-primary", accept: "image/*" },
  { v: "Reel", label: "Reel", icon: Film, bg: "bg-[oklch(0.65_0.22_15)]", accept: "video/*,.mov,.mkv,.avi,.3gp,.flv,.wmv,.ts,.mts,.m2ts,.hevc" },
  { v: "Video", label: "Video", icon: VideoIcon, bg: "bg-[oklch(0.55_0.22_295)]", accept: "video/*,.mov,.mkv,.avi,.3gp,.flv,.wmv,.ts,.mts,.m2ts,.hevc" },
  { v: "Write", label: "Write", icon: PenLine, bg: "bg-[oklch(0.82_0.17_95)]", accept: "image/*" },
];

export function CreatePostSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [type, setType] = useState<PostType | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [extraPhotos, setExtraPhotos] = useState<File[]>([]);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [category, setCategory] = useState<string>("Fashion");
  const [industry, setIndustry] = useState<string>("Fashion");
  const [isHd, setIsHd] = useState<boolean>(false);
  const [collab, setCollab] = useState("");
  const [transcodePct, setTranscodePct] = useState<number | null>(null);

  const createFn = useServerFn(createPost);

  const reset = () => { setType(null); setFile(null); setExtraPhotos([]); setCoverFile(null); setTitle(""); setCaption(""); setCollab(""); setIsHd(false); setTranscodePct(null); };
  const close = () => { reset(); onClose(); };

  const mut = useMutation({
    mutationFn: async () => {
      if (!type || !title) throw new Error("Title required");
      if (!user) throw new Error("Sign in required");
      const mod = moderateText(title, caption, collab);
      if (!mod.ok) throw new Error(mod.reason);
      const isMedia = type === "Photo" || type === "Reel" || type === "Video";
      if (isMedia && !file) throw new Error("Pick a file");

      let media_url: string | null = null;
      let cover_url = "";
      let slides: string[] = [];

      const uploadOne = async (f: File, kind: "cover" | "media" | "slide") => {
        const ext = f.name.split(".").pop() ?? "bin";
        const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${kind}.${ext}`;
        const { error } = await supabase.storage.from("creator-media").upload(path, f, { upsert: false, contentType: f.type });
        if (error) throw error;
        return path;
      };

      if (isMedia) {
        let mediaFile = file!;
        if ((type === "Reel" || type === "Video") && mediaFile.size > 2 * 1024 * 1024 * 1024) {
          throw new Error("Video must be under 2 GB");
        }
        if ((type === "Reel" || type === "Video") && shouldTranscode(mediaFile)) {
          setTranscodePct(0);
          try {
            mediaFile = await transcodeToMp4(mediaFile, (p) => setTranscodePct(Math.round(p * 100)));
          } catch (err) {
            console.error("Transcode failed, uploading original:", err);
            toast.message("Couldn't optimize video — uploading the original.");
          } finally {
            setTranscodePct(null);
          }
        }
        const mediaUrl = await uploadOne(mediaFile, "media");
        if (type === "Reel" || type === "Video") {
          let poster: File | null = coverFile;
          if (!poster) {
            try { poster = await captureVideoPoster(mediaFile); } catch { poster = null; }
          }
          cover_url = poster ? await uploadOne(poster, "cover") : mediaUrl;
          media_url = mediaUrl;
        } else {
          cover_url = mediaUrl;
          if (type === "Photo" && extraPhotos.length > 0) {
            const extraPaths = await Promise.all(extraPhotos.slice(0, 9).map((f) => uploadOne(f, "slide")));
            slides = [mediaUrl, ...extraPaths];
          }
        }
      }

      await createFn({
        data: {
          type,
          title,
          caption,
          category,
          industry,
          is_hd: isHd,
          cover_url,
          media_url,
          trailer_url: media_url,
          slides,
          collab_brand: collab || null,
        },
      });
    },
    onSuccess: () => {
      toast.success("Posted!");
      qc.invalidateQueries({ queryKey: ["posts"] });
      close();
    },
    onError: (e: any) => toast.error(e?.message ?? "Failed to post"),
  });

  if (!open) return null;

  if (!user) {
    return (
      <Sheet onClose={onClose} title="Sign in to post">
        <p className="text-sm text-muted-foreground">Create a creator account to upload photos, reels, videos and written work.</p>
        <button
          onClick={() => { onClose(); navigate({ to: "/auth" }); }}
          className="mt-4 w-full rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground"
        >
          Sign in / Sign up
        </button>
      </Sheet>
    );
  }

  if (!type) {
    return (
      <Sheet onClose={close} title="Create">
        <div className="grid grid-cols-2 gap-3 pt-2">
          {TYPE_OPTS.map((t) => (
            <button key={t.v} onClick={() => setType(t.v)} className="flex flex-col items-center gap-2 rounded-2xl bg-surface-elevated p-5">
              <span className={`grid h-14 w-14 place-items-center rounded-2xl ${t.bg} text-white shadow-card`}>
                <t.icon className="h-7 w-7" />
              </span>
              <span className="font-semibold">{t.label}</span>
            </button>
          ))}
        </div>
      </Sheet>
    );
  }

  const cur = TYPE_OPTS.find((t) => t.v === type)!;
  const acceptMedia = cur.accept;

  return (
    <Sheet onClose={close} title={`New ${cur.label}`}>
      <div className="space-y-3">
        {(type === "Photo" || type === "Reel" || type === "Video" || type === "Write") && (
          <FilePick
            label={type === "Write" ? "Cover image" : `Upload ${type.toLowerCase()}`}
            accept={acceptMedia}
            file={file}
            onChange={setFile}
          />
        )}
        {(type === "Reel" || type === "Video") && (
          <FilePick label="Cover image (optional)" accept="image/*" file={coverFile} onChange={setCoverFile} />
        )}
        {type === "Photo" && (
          <Field label={`Add more photos (optional, up to 9)`}>
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-surface-elevated px-3 py-3 text-sm">
              <span className="truncate text-muted-foreground">
                {extraPhotos.length ? `${extraPhotos.length} extra selected` : "Tap to add slides…"}
              </span>
              <Upload className="h-4 w-4 text-primary" />
              <input
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => setExtraPhotos(Array.from(e.target.files ?? []).slice(0, 9))}
              />
            </label>
            <span className="mt-1 block text-[10px] text-muted-foreground">First photo above is slide 1. These appear as additional swipeable slides.</span>
          </Field>
        )}


        <Field label="Title">
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140}
            className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary"
            placeholder="Give it a catchy title" />
        </Field>
        <Field label="Caption">
          <textarea value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={2000} rows={3}
            className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary"
            placeholder="Tell the story…" />
        </Field>
        <Field label="Category">
          <select value={category} onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary">
            {CATEGORIES.filter((c) => c !== "All").map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Industry">
          <select value={industry} onChange={(e) => setIndustry(e.target.value)}
            className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary">
            {INDUSTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <span className="mt-1 block text-[10px] text-muted-foreground">Helps the algorithm surface your work to the right audience.</span>
        </Field>
        <label className="flex items-center justify-between gap-3 rounded-xl bg-surface-elevated px-3 py-3">
          <span>
            <span className="block text-sm font-semibold">4K / HD quality</span>
            <span className="block text-[10px] text-muted-foreground">Crisp, cinematic visuals get boosted to the top of the feed.</span>
          </span>
          <input type="checkbox" checked={isHd} onChange={(e) => setIsHd(e.target.checked)} className="h-5 w-5 accent-[oklch(0.72_0.18_55)]" />
        </label>
        <Field label="Brand collab (optional)">
          <input value={collab} onChange={(e) => setCollab(e.target.value)} maxLength={80}
            className="w-full rounded-xl bg-surface-elevated px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary"
            placeholder="Brand name if this is sponsored" />
        </Field>

        <button
          disabled={mut.isPending}
          onClick={() => mut.mutate()}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {mut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {transcodePct !== null
            ? `Optimizing video… ${transcodePct}%`
            : mut.isPending ? "Publishing…" : "Publish"}
        </button>
        {transcodePct !== null && (
          <p className="mt-1 text-center text-[10px] text-muted-foreground">
            Converting to MP4 for instant playback — stays on your device.
          </p>
        )}
        <p className="mt-2 text-center text-[10px] text-muted-foreground">
          No sexual, nude or adult content. Posts that break our community guidelines are removed.
        </p>
      </div>
    </Sheet>
  );
}

function Sheet({ children, onClose, title }: { children: React.ReactNode; onClose: () => void; title: string }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[88vh] w-full max-w-[480px] overflow-y-auto rounded-t-3xl bg-popover p-5 pb-10 shadow-glow">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full bg-surface-elevated">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function FilePick({ label, accept, file, onChange }: { label: string; accept: string; file: File | null; onChange: (f: File | null) => void }) {
  return (
    <Field label={label}>
      <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-surface-elevated px-3 py-3 text-sm">
        <span className="truncate text-muted-foreground">{file ? file.name : "Tap to choose…"}</span>
        <Upload className="h-4 w-4 text-primary" />
        <input type="file" accept={accept} hidden onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
      </label>
    </Field>
  );
}