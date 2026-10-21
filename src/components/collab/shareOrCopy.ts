import { toast } from "sonner";
import type { ShareLink } from "@/lib/collab/share";

/** Copies the link and says so; a clipboard failure tells the creator how to copy by hand. */
export async function copyLink(link: ShareLink): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(link.url);
    toast.success("Link copied");
    return true;
  } catch {
    toast.error("Couldn't copy. Press and hold the link under “Your booking page” to copy it.");
    return false;
  }
}

/**
 * Opens the phone's share sheet (WhatsApp, Instagram, SMS…). Where sharing is
 * not supported, or fails, the link is copied instead. A cancelled share does nothing.
 */
export async function shareOrCopy(link: ShareLink, displayName?: string | null): Promise<void> {
  const data =
    link.kind === "booking"
      ? {
          title: "Book me on SokoSauti",
          text: "Book me for your next campaign on SokoSauti.",
          url: link.url,
        }
      : {
          title: `${displayName?.trim() || "Me"} on SokoSauti Creators`,
          text: "See my work on SokoSauti Creators.",
          url: link.url,
        };
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share(data);
      return;
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
    }
  }
  await copyLink(link);
}
