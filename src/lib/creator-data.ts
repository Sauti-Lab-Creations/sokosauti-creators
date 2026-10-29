export type ContentType = "Photo" | "Video" | "Reel" | "Write";

export interface CreatorPost {
  id: string;
  type: ContentType;
  title: string;
  category: string;
  image: string;
  /** Optional video/trailer url for autoplay previews */
  video?: string;
  creator: {
    name: string;
    location: string;
    avatar: string;
    verified?: boolean;
  };
  likes: number;
  comments: number;
  /** If set, this post is the published side of a brand collaboration */
  collabBrand?: string;
}

const u = (id: string, w = 800) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

export const CATEGORIES = [
  "All",
  "Fashion",
  "Lifestyle",
  "Tech",
  "Beauty",
  "Travel",
  "Food",
  "Music",
  "Art",
  "Comedy",
  "Fitness",
  "Education",
  "Business",
  "Gaming",
] as const;

/** A post's topic: one of the home filter chips other than "All". */
export type PostTopic = Exclude<(typeof CATEGORIES)[number], "All">;

/** The topics a creator can give a post, in chip order (spec 4.6). */
export const POST_TOPICS: readonly PostTopic[] = CATEGORIES.filter(
  (c): c is PostTopic => c !== "All",
);

export const INDUSTRIES = [
  "Fashion",
  "Beauty & Skincare",
  "Music",
  "Film & TV",
  "Photography",
  "Art & Design",
  "Lifestyle",
  "Travel",
  "Food & Drink",
  "Tech",
  "Fitness & Sport",
  "Automotive",
  "Real Estate",
  "Business",
  "Education",
  "Comedy",
  "Other",
] as const;

export const POSTS: CreatorPost[] = [
  {
    id: "1",
    type: "Photo",
    title: "Golden hour glow ✨",
    category: "Fashion",
    image: u("photo-1531123897727-8f129e1688ce"),
    creator: { name: "Amara J.", location: "Lagos, NG", avatar: u("photo-1531123897727-8f129e1688ce", 200), verified: true },
    likes: 2400, comments: 184,
  },
  {
    id: "2",
    type: "Reel",
    title: "Captured beauty in motion",
    category: "Travel",
    image: u("photo-1500835556837-99ac94a94552"),
    video: "https://cdn.coverr.co/videos/coverr-hot-air-balloons-flying-over-cappadocia-2633/1080p.mp4",
    creator: { name: "Jake M.", location: "Cape Town, SA", avatar: u("photo-1531427186611-ecfd6d936c79", 200) },
    likes: 1800, comments: 92,
  },
  {
    id: "3",
    type: "Video",
    title: "Top 5 style tips for men",
    category: "Fashion",
    image: u("photo-1492447166138-50c3889fccb1"),
    video: "https://cdn.coverr.co/videos/coverr-a-man-in-a-leather-jacket-7141/1080p.mp4",
    creator: { name: "Kobby E.", location: "Accra, GH", avatar: u("photo-1500648767791-00dcc994a43e", 200), verified: true },
    likes: 3100, comments: 240,
    collabBrand: "Urban Threads",
  },
  {
    id: "4",
    type: "Photo",
    title: "Skincare that feels like you",
    category: "Beauty",
    image: u("photo-1556228720-195a672e8a03"),
    creator: { name: "Nandi K.", location: "Nairobi, KE", avatar: u("photo-1438761681033-6461ffad8d80", 200), verified: true },
    likes: 2600, comments: 311,
    collabBrand: "Mela Skin",
  },
  {
    id: "5",
    type: "Reel",
    title: "Joy in the curls",
    category: "Lifestyle",
    image: u("photo-1531746020798-e6953c6e8e04"),
    video: "https://cdn.coverr.co/videos/coverr-a-woman-laughing-in-the-park-4974/1080p.mp4",
    creator: { name: "Zara O.", location: "Kampala, UG", avatar: u("photo-1531746020798-e6953c6e8e04", 200) },
    likes: 1500, comments: 76,
  },
  {
    id: "6",
    type: "Video",
    title: "Listening for the beat drop",
    category: "Music",
    image: u("photo-1511671782779-c97d3d27a1d4"),
    video: "https://cdn.coverr.co/videos/coverr-young-man-with-headphones-2633/1080p.mp4",
    creator: { name: "Tunde A.", location: "Abuja, NG", avatar: u("photo-1531123897727-8f129e1688ce", 200) },
    likes: 980, comments: 41,
  },
  {
    id: "7",
    type: "Photo",
    title: "Studio quiet, mind loud",
    category: "Art",
    image: u("photo-1517245386807-bb43f82c33c4"),
    creator: { name: "Imani R.", location: "Dar es Salaam, TZ", avatar: u("photo-1517245386807-bb43f82c33c4", 200) },
    likes: 1200, comments: 58,
  },
  {
    id: "8",
    type: "Reel",
    title: "Sunset linen drape",
    category: "Fashion",
    image: u("photo-1469334031218-e382a71b716b"),
    video: "https://cdn.coverr.co/videos/coverr-a-woman-walking-in-the-desert-3251/1080p.mp4",
    creator: { name: "Sade B.", location: "Marrakech, MA", avatar: u("photo-1469334031218-e382a71b716b", 200), verified: true },
    likes: 4100, comments: 412,
    collabBrand: "Sahara Linen",
  },
];

export interface Collaboration {
  id: string;
  brand: string;
  brandLogo: string;
  title: string;
  brief: string;
  budgetUsd: number;
  deadline: string; // ISO
  status: "Invited" | "Accepted" | "InProgress" | "Submitted" | "Approved" | "Paid";
  deliverables: { type: ContentType; count: number }[];
}

export const COLLABS: Collaboration[] = [
  {
    id: "c1",
    brand: "Mela Skin",
    brandLogo: u("photo-1556228720-195a672e8a03", 200),
    title: "Launch campaign — Glow Serum",
    brief: "1 reel + 2 photos showcasing the new Glow Serum routine. Soft natural lighting. Brand-safe captions.",
    budgetUsd: 450,
    deadline: "2026-06-20",
    status: "Invited",
    deliverables: [{ type: "Reel", count: 1 }, { type: "Photo", count: 2 }],
  },
  {
    id: "c2",
    brand: "Urban Threads",
    brandLogo: u("photo-1492447166138-50c3889fccb1", 200),
    title: "Men's SS26 lookbook",
    brief: "Style 3 outfits from the SS26 collection. 1 long-form video review.",
    budgetUsd: 800,
    deadline: "2026-06-28",
    status: "InProgress",
    deliverables: [{ type: "Video", count: 1 }, { type: "Photo", count: 3 }],
  },
  {
    id: "c3",
    brand: "Sahara Linen",
    brandLogo: u("photo-1469334031218-e382a71b716b", 200),
    title: "Desert capsule — Reel set",
    brief: "Two cinematic reels in golden-hour light.",
    budgetUsd: 600,
    deadline: "2026-07-05",
    status: "Submitted",
    deliverables: [{ type: "Reel", count: 2 }],
  },
];

export const CURRENT_CREATOR = {
  name: "Amara Johnson",
  handle: "@amara.j",
  location: "Lagos, Nigeria",
  avatar: u("photo-1531123897727-8f129e1688ce", 400),
  verified: true,
  bio: "Fashion + lifestyle storyteller. Soft light, bold colour. Open to brand collabs.",
  followers: 48200,
  following: 312,
  posts: 84,
  engagementRate: 6.4,
  earningsUsd: 3450,
  tierName: "Standard Creator",
  ratePerPost: 250,
  ratePerReel: 400,
  ratePerVideo: 650,
  categories: ["Fashion", "Beauty", "Lifestyle"],
};

export function formatCount(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}
