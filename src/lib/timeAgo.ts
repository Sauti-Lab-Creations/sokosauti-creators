// A post's age as Home's card says it ("just now", "5m ago", "3 hours ago", "2w ago", then the
// date). Moved here from FeedPost.tsx so the post sheet's "Edited" line says it the same way.

export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)}m ago`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)} ${Math.floor(h) === 1 ? "hour" : "hours"} ago`;
  const d = h / 24;
  if (d < 7) return `${Math.floor(d)} ${Math.floor(d) === 1 ? "day" : "days"} ago`;
  if (d < 30) return `${Math.floor(d / 7)}w ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
