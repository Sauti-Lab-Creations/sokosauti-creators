import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/unsubscribe")({
  validateSearch: (s: Record<string, unknown>) => ({ token: typeof s.token === "string" ? s.token : "" }),
  head: () => ({
    meta: [
      { title: "Unsubscribe — SokoSauti Creators" },
      { name: "description", content: "Stop app emails from SokoSauti Creators." },
      { property: "og:title", content: "Unsubscribe — SokoSauti Creators" },
      { property: "og:description", content: "Stop app emails from SokoSauti Creators." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: UnsubscribePage,
});

type State = "loading" | "valid" | "used" | "invalid" | "done" | "error";

function UnsubscribePage() {
  const { token } = Route.useSearch();
  const [state, setState] = useState<State>("loading");

  useEffect(() => {
    if (!token) return setState("invalid");
    fetch(`/email/unsubscribe?token=${encodeURIComponent(token)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (j.valid) setState("valid");
        else if (j.reason === "already_unsubscribed") setState("used");
        else setState("invalid");
      })
      .catch(() => setState("error"));
  }, [token]);

  const confirm = async () => {
    const r = await fetch("/email/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const j = await r.json().catch(() => ({}));
    setState(j.success || j.reason === "already_unsubscribed" ? "done" : "error");
  };

  const msg: Record<State, string> = {
    loading: "Checking your link…",
    valid: "Stop receiving app emails from SokoSauti Creators?",
    used: "You're already unsubscribed.",
    invalid: "This unsubscribe link is invalid or expired.",
    done: "You've been unsubscribed.",
    error: "Something went wrong. Please try again.",
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-6">
      <div className="max-w-sm w-full text-center space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">Email preferences</h1>
        <p className="text-muted-foreground">{msg[state]}</p>
        {state === "valid" && <Button onClick={confirm} className="w-full">Confirm unsubscribe</Button>}
      </div>
    </main>
  );
}
