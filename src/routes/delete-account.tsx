import { createFileRoute } from "@tanstack/react-router";
import DeleteAccountPage from "@/components/account/DeleteAccountPage";

// Public page: the Google Play "account deletion URL". Indexable, no robots tag.
export const Route = createFileRoute("/delete-account")({
  head: () => ({
    meta: [
      { title: "Delete Your SokoSauti Creators Account" },
      {
        name: "description",
        content:
          "How to delete your SokoSauti Creators account in the app or on creators.sokosauti.com, or by email, and which data is deleted or kept, and for how long.",
      },
      { property: "og:title", content: "Delete Your SokoSauti Creators Account" },
      {
        property: "og:description",
        content:
          "How to delete your SokoSauti Creators account in the app or on creators.sokosauti.com, or by email, and which data is deleted or kept, and for how long.",
      },
      { property: "og:url", content: "https://creators.sokosauti.com/delete-account" },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/delete-account" }],
  }),
  component: DeleteAccountPage,
});
