// The stories tray's order and the viewer's path through it (creators-social SPEC §6.1 and §8.3).
// One group per person; your own group is first and the tray draws it once, in your slot (never
// again as a separate tile: the bug in the owner's screenshot 04); then people with anything
// unseen, newest story first; then people you have fully seen, newest first. A person's stories
// play oldest to newest, starting at their first unseen one (yours at the oldest). listStories
// groups with `groupStories`, so the server and the screens agree.
import type { ChatPeer, StoryGroup, StoryItem } from "./types";

export type StoryRow = {
  id: string;
  user_id: string;
  media_url: string;
  media_type: string;
  caption: string | null;
  created_at: string;
  expires_at?: string | null;
};

const time = (iso: string) => new Date(iso).getTime();

/** Oldest first; equal times by id, so the order never flips between loads. */
function byAge(a: StoryItem, b: StoryItem): number {
  return time(a.created_at) - time(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** The newest story's time in a group (its stories are oldest first). */
export function newestAt(group: StoryGroup): number {
  const last = group.stories[group.stories.length - 1];
  return last ? time(last.created_at) : 0;
}

/**
 * Groups story rows per person, in tray order. `seen` is this viewer's `story_views`;
 * `canMessage` the people a direct chat may be opened with (brands and people you follow);
 * `viewerCounts` the views of your own stories (your own view left out).
 */
export function groupStories(
  rows: StoryRow[],
  opts: {
    me: string;
    profiles: Map<string, ChatPeer>;
    seen: Set<string>;
    canMessage?: Set<string>;
    viewerCounts?: Map<string, number>;
  },
): StoryGroup[] {
  const groups = new Map<string, StoryGroup>();
  for (const r of rows) {
    const user = opts.profiles.get(r.user_id);
    if (!user) continue;
    const own = r.user_id === opts.me;
    const group = groups.get(r.user_id) ?? {
      user,
      stories: [],
      seen: true,
      can_message: !own && !!opts.canMessage?.has(r.user_id),
    };
    if (group.stories.some((s) => s.id === r.id)) continue;
    const item: StoryItem = {
      id: r.id,
      media_url: r.media_url,
      media_type: r.media_type,
      caption: r.caption,
      created_at: r.created_at,
      expires_at: r.expires_at ?? null,
      seen: own || opts.seen.has(r.id),
    };
    if (own) item.viewer_count = opts.viewerCounts?.get(r.id) ?? 0;
    group.stories.push(item);
    if (!item.seen) group.seen = false;
    groups.set(r.user_id, group);
  }
  for (const g of groups.values()) g.stories.sort(byAge);
  return orderGroups(Array.from(groups.values()), opts.me);
}

/** Tray order: your own group, then anything unseen (newest first), then all seen (newest first). */
export function orderGroups(groups: StoryGroup[], me: string): StoryGroup[] {
  const rank = (g: StoryGroup) => (g.user.id === me ? 0 : g.seen ? 2 : 1);
  return [...groups].sort((a, b) => rank(a) - rank(b) || newestAt(b) - newestAt(a));
}

/**
 * The tray's two parts: your slot (your group, or none) and everyone else, each person once.
 * Your own group never reaches `others`, wherever the list put it.
 */
export function trayParts(
  groups: StoryGroup[] | undefined,
  me: string | undefined,
): { own: StoryGroup | null; others: StoryGroup[] } {
  const list = orderGroups(groups ?? [], me ?? "");
  const own = (me && list.find((g) => g.user.id === me && g.stories.length)) || null;
  const met = new Set<string>();
  const others = list.filter((g) => {
    if (g.user.id === me || met.has(g.user.id) || !g.stories.length) return false;
    met.add(g.user.id);
    return true;
  });
  return { own, others };
}

/** How many of a person's stories you haven't seen. */
export const newCount = (group: StoryGroup) => group.stories.filter((s) => !s.seen).length;

/** The story a tile shows: the person's latest. */
export const latestStory = (group: StoryGroup): StoryItem | undefined =>
  group.stories[group.stories.length - 1];

/** Where a person's stories start: the first you haven't seen; yours (and all seen) at the oldest. */
export function startIndex(group: StoryGroup, me: string | undefined): number {
  if (group.user.id === me) return 0;
  const i = group.stories.findIndex((s) => !s.seen);
  return i === -1 ? 0 : i;
}

export type StoryPos = { userId: string; index: number };

/** The story to open for a person (a tray tile or a ringed chat avatar). */
export function openAt(group: StoryGroup, me: string | undefined): StoryPos {
  return { userId: group.user.id, index: startIndex(group, me) };
}

/**
 * One tap forward (1) or back (-1). Forward: the next story; after a person's last, the next
 * person in tray order at their first unseen story; after the last person, or after your own last
 * story (you opened it to check your own), `null`: the viewer closes. Back: the previous story;
 * before a person's first, the previous person's last; at the very first story, the same story
 * again (it restarts). Your own stories never step into someone else's.
 */
export function stepStory(
  groups: StoryGroup[],
  me: string | undefined,
  pos: StoryPos,
  dir: 1 | -1,
): StoryPos | null {
  const { own, others } = trayParts(groups, me);
  const isOwn = pos.userId === me;
  const group = isOwn ? own : others.find((g) => g.user.id === pos.userId);
  if (!group) return null;
  const next = pos.index + dir;
  if (next >= 0 && next < group.stories.length) return { userId: pos.userId, index: next };
  if (dir === 1) {
    if (isOwn) return null;
    const after = others[others.findIndex((g) => g.user.id === pos.userId) + 1];
    return after ? openAt(after, me) : null;
  }
  if (isOwn) return { userId: pos.userId, index: 0 };
  const before = others[others.findIndex((g) => g.user.id === pos.userId) - 1];
  return before
    ? { userId: before.user.id, index: before.stories.length - 1 }
    : { userId: pos.userId, index: 0 };
}

/**
 * The person after (1) or before (-1) this one, for a swipe or Shift+arrow: `null` at either end
 * and always for your own stories.
 */
export function stepPerson(
  groups: StoryGroup[],
  me: string | undefined,
  userId: string,
  dir: 1 | -1,
): StoryPos | null {
  if (userId === me) return null;
  const { others } = trayParts(groups, me);
  const i = others.findIndex((g) => g.user.id === userId);
  const to = i === -1 ? undefined : others[i + dir];
  return to ? openAt(to, me) : null;
}
