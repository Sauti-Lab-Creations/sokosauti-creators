import { createFileRoute } from "@tanstack/react-router";
import ChildSafetyPage from "@/components/safety/ChildSafetyPage";

// Public page: the Google Play "Safety standards URL" (Child Safety Standards policy).
// Indexable, no robots tag, not a PDF.
export const Route = createFileRoute("/child-safety")({
  head: () => ({
    meta: [
      { title: "Child Safety Standards · SokoSauti Creators" },
      {
        name: "description",
        content:
          "SokoSauti Creators' standards against child sexual abuse and exploitation (CSAE): what is not allowed, how to report it in the app or by email, what we do with reports, and how we work with the authorities.",
      },
      { property: "og:title", content: "Child Safety Standards · SokoSauti Creators" },
      {
        property: "og:description",
        content:
          "SokoSauti Creators' standards against child sexual abuse and exploitation (CSAE): what is not allowed, how to report it in the app or by email, what we do with reports, and how we work with the authorities.",
      },
      { property: "og:url", content: "https://creators.sokosauti.com/child-safety" },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/child-safety" }],
  }),
  component: ChildSafetyPage,
});
