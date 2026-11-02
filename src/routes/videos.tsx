// The old Videos tab. Owner, 1 Nov 2026: it is the Reels tab now (/reels). Old links and shared
// `/videos?p=<id>` links land there with the same `p`, replacing this entry in the history.
import { createFileRoute, redirect } from "@tanstack/react-router";
import { ReelsSearchSchema } from "./reels";

export const Route = createFileRoute("/videos")({
  validateSearch: (s) => ReelsSearchSchema.parse(s),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/reels", search, replace: true });
  },
});
