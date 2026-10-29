import type { PostKind } from "@/components/create/types";

export type RateNudgeProps = {
  /** The kind that just went live. */
  kind: PostKind;
  /** Only Premium creators have a rate card. */
  isPremium: boolean;
};

// The rate nudge under JustPosted (spec S16-a), filled in by the upload UI agent.
export function RateNudge(_props: RateNudgeProps) {
  return null;
}
