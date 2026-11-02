// Shapes the Chat and story screens share with their server functions (src/lib/chat.functions.ts
// re-exports them). Pure types: the client helpers in this folder import them without pulling the
// server code in.

export type ChatPeer = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  verified: boolean;
  is_premium: boolean;
  /** A SokoSauti brand account (`brand_identities`): anyone may message it. */
  is_brand: boolean;
};

export type StoryItem = {
  id: string;
  media_url: string;
  media_type: string;
  caption: string | null;
  created_at: string;
  expires_at: string | null;
  /** This viewer has a `story_views` row for it; always true for your own stories. */
  seen: boolean;
  /** Your own stories only: who viewed it, the owner's own view left out. */
  viewer_count?: number;
};

export type StoryGroup = {
  user: ChatPeer;
  /** Oldest first: the order they play in. */
  stories: StoryItem[];
  /** Every story seen (always true for your own group). */
  seen: boolean;
  /**
   * You may open a direct chat with this person: a brand, or someone you follow (the rule
   * `startDirectConversation` applies). False for your own group.
   */
  can_message: boolean;
};
