import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Plus, X, Loader2, ChevronLeft, ChevronRight, Flag } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { createStory, listStories, markStorySeen, type StoryGroup } from "@/lib/chat.functions";
import { validateUploadedMedia } from "@/lib/mediaValidation.functions";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { ReportSheet } from "@/components/report/ReportSheet";

const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic"]);
const VIDEO_EXT = new Set(["mp4", "webm", "mov", "m4v"]);

export function StoryRail() {
  const { user } = useSession();
  const qc = useQueryClient();
  const listFn = useServerFn(listStories);
  const createFn = useServerFn(createStory);
  const validateFn = useServerFn(validateUploadedMedia);
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState<StoryGroup | null>(null);

  const { data: groups } = useQuery({
    queryKey: ["stories"],
    queryFn: () => listFn(),
    enabled: !!user,
    staleTime: 30_000,
  });

  const upload = async (file: File) => {
    if (!user) return;
    setUploading(true);
    try {
      const ext = (file.name.split(".").pop() ?? "").toLowerCase();
      const isVideo = VIDEO_EXT.has(ext);
      if (!IMAGE_EXT.has(ext) && !isVideo) throw new Error("Use a photo or a short video");
      if (file.size > 40 * 1024 * 1024) throw new Error("Story must be under 40 MB");
      const path = `${user.id}/stories/${Date.now()}.${ext === "jpeg" ? "jpg" : ext}`;
      const { error } = await supabase.storage.from("creator-media").upload(path, file, { contentType: file.type });
      if (error) throw error;
      await validateFn({ data: { path } });
      const { data: pub } = supabase.storage.from("creator-media").getPublicUrl(path);
      await createFn({ data: { media_url: pub.publicUrl, media_type: isVideo ? "video" : "image" } });
      toast.success("Story added — live for 24 hours");
      qc.invalidateQueries({ queryKey: ["stories"] });
    } catch (e) {
      console.error(e);
      toast.error(e instanceof Error ? e.message : "Couldn't add story");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <>
      <div className="-mx-5 flex gap-3 overflow-x-auto px-5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading}
          className="flex h-24 w-20 shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-border bg-surface text-muted-foreground active:scale-[0.97]"
        >
          {uploading ? (
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
          ) : (
            <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-primary text-primary-foreground">
              <Plus className="h-4 w-4" />
            </span>
          )}
          <span className="text-[10px] font-semibold">Add story</span>
        </button>

        {(groups ?? []).map((g) => (
          <button
            key={g.user.id}
            type="button"
            onClick={() => setViewing(g)}
            className="relative h-24 w-20 shrink-0 overflow-hidden rounded-2xl bg-surface active:scale-[0.97]"
          >
            <span
              className={`absolute inset-0 rounded-2xl border-2 ${g.seen ? "border-border" : "border-primary"}`}
              aria-hidden
            />
            {g.stories[0]?.media_type === "video" ? (
              <video src={g.stories[0].media_url} muted playsInline className="h-full w-full object-cover" />
            ) : (
              <img src={g.stories[0]?.media_url} alt="" className="h-full w-full object-cover" />
            )}
            <span className="absolute inset-x-0 bottom-0 flex items-center gap-0.5 bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-4">
              <span className="truncate text-[10px] font-semibold text-white">@{g.user.handle}</span>
              {g.user.verified && g.user.is_premium && <VerifiedBadge className="h-3 w-3 shrink-0" />}
            </span>
          </button>
        ))}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
        }}
      />

      {viewing && <StoryViewer group={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

function StoryViewer({ group, onClose }: { group: StoryGroup; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const { user } = useSession();
  const qc = useQueryClient();
  const seenFn = useServerFn(markStorySeen);
  const story = group.stories[i];
  const seen = useMutation({
    mutationFn: (id: string) => seenFn({ data: { story_id: id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stories"] }),
  });

  const step = (dir: 1 | -1) => {
    const next = i + dir;
    if (next < 0) return;
    if (next >= group.stories.length) return onClose();
    setI(next);
  };

  if (!story) return null;
  if (!seen.isPending && seen.variables !== story.id) seen.mutate(story.id);

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-background/98 backdrop-blur-sm">
      <div className="flex items-center gap-2 px-4 pt-5">
        <div className="flex flex-1 gap-1">
          {group.stories.map((s, idx) => (
            <span key={s.id} className={`h-0.5 flex-1 rounded-full ${idx <= i ? "bg-primary" : "bg-border"}`} />
          ))}
        </div>
        <button type="button" onClick={onClose} aria-label="Close stories" className="text-muted-foreground">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex items-center gap-2 px-4 py-3">
        {group.user.avatar_url ? (
          <img src={group.user.avatar_url} alt="" className="h-8 w-8 rounded-full object-cover" />
        ) : (
          <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-primary text-xs font-bold text-primary-foreground">
            {group.user.display_name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="flex-1 text-sm font-semibold">@{group.user.handle}</span>
        {user?.id !== group.user.id && (
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            aria-label="Report story"
            className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground"
          >
            <Flag className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="relative flex-1 overflow-hidden">
        {story.media_type === "video" ? (
          <video src={story.media_url} autoPlay controls playsInline className="h-full w-full object-contain" />
        ) : (
          <img src={story.media_url} alt={story.caption ?? "Story"} className="h-full w-full object-contain" />
        )}
        <button type="button" aria-label="Previous" onClick={() => step(-1)} className="absolute inset-y-0 left-0 grid w-1/4 place-items-start pl-2 pt-1/2 text-muted-foreground">
          <ChevronLeft className="my-auto h-6 w-6 opacity-40" />
        </button>
        <button type="button" aria-label="Next" onClick={() => step(1)} className="absolute inset-y-0 right-0 grid w-1/4 place-items-end pr-2 text-muted-foreground">
          <ChevronRight className="my-auto h-6 w-6 opacity-40" />
        </button>
      </div>

      {story.caption && <p className="px-5 pb-8 pt-3 text-center text-sm text-foreground/90">{story.caption}</p>}
      {reportOpen && (
        <ReportSheet
          subjects={[
            {
              type: "story",
              id: story.id,
              label: "This story",
              name: `Story by @${group.user.handle}`,
            },
            {
              type: "profile",
              id: group.user.id,
              label: `@${group.user.handle}'s account`,
              name: group.user.display_name,
            },
          ]}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}
