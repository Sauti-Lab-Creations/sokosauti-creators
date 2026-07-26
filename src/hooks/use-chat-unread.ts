import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useSession } from "@/hooks/use-session";
import { chatUnreadTotal } from "@/lib/chat.functions";

export function useChatUnread() {
  const { user } = useSession();
  const fn = useServerFn(chatUnreadTotal);
  const q = useQuery({
    queryKey: ["chat-unread", user?.id],
    queryFn: () => fn(),
    enabled: !!user,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
  return q.data?.count ?? 0;
}
