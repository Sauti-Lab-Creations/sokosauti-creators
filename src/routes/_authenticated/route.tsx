import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Back to this page after sign-in (the safety email links to /admin/reports?report=…).
    const toSignIn = () =>
      redirect({ to: "/auth", search: { mode: "signin", redirect: location.href } });
    const { data: local } = await supabase.auth.getSession();
    if (!local.session) throw toSignIn();
    const { data, error } = await supabase.auth.getUser();
    if (data.user) return { user: data.user };
    const status = (error as { status?: number } | null)?.status;
    if (error?.name === "AuthSessionMissingError" || status === 401 || status === 403) {
      // The session is gone on the server: drop the local copy too, so /auth does not send the
      // person straight back here.
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      throw toSignIn();
    }
    // Supabase could not be reached: show the error rather than bouncing between pages.
    throw error ?? new Error("Couldn't check your sign-in. Please try again.");
  },
  component: () => <Outlet />,
});
