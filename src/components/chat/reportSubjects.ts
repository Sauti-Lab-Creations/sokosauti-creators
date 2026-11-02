// What a Report entry in Chat offers (AGENTS.md "Child safety and reports": every chat and message
// has one). A chat, from the Chat list's row sheet or the conversation's flag, offers the chat and,
// in a direct chat, the person's account: the same subjects in both places. A message, from its
// long-press sheet, is reported as itself (`ReportTarget "message"`; the server snapshots it).
import type { ReportSubject } from "@/components/report/ReportSheet";
import type { ChatPeer } from "@/lib/chat/types";
import { t } from "./copy";

export function chatReportSubjects(chat: {
  id: string;
  is_group: boolean;
  name: string;
  peers: ChatPeer[];
}): ReportSubject[] {
  const peer = chat.is_group ? null : chat.peers[0];
  return [
    { type: "conversation", id: chat.id, label: t("report.chat"), name: chat.name },
    ...(peer
      ? [
          {
            type: "profile" as const,
            id: peer.id,
            label: t("report.account", { h: peer.handle }),
            name: peer.display_name,
          },
        ]
      : []),
  ];
}

export function messageReportSubjects(
  message: { id: string },
  senderName: string,
): ReportSubject[] {
  return [
    {
      type: "message",
      id: message.id,
      label: t("report.message"),
      name: t("msg.reportName", { name: senderName }),
    },
  ];
}
