// Every string the Chat list, a conversation's header and messages, the stories tray and the add
// story screen show (creators-social SPEC §5.5, §6.4, §7). `{name}` marks a variable, filled by
// `t(key, vars)`. The app shows English (`en`); `sw` holds Swahili drafts for the translator pass,
// the app's copy pattern (src/components/auth/copy.ts). tests/chat/copy.test.ts checks every
// `t("...")` in src/components/chat and the two chat routes against this file. Row times live in
// src/lib/chat/chatTime.ts.

const en = {
  // The list
  title: "Chat",
  me: "Your profile",
  "search.ph": "Search chats",
  "search.clear": "Clear search",
  "chips.label": "Show",
  "chip.all": "All",
  "chip.unread": "Unread",
  "chip.brands": "Brands",
  "chip.direct": "Direct",
  "chip.community": "Community",
  "chip.a11y": "{label}, {n} chats",
  "list.label": "Chats",
  loading: "Loading chats",
  "row.you": "You:",
  "row.hello": "Say hello",
  "row.brand": "Brand",
  "row.a11y": "{name}{verified}{brand}. {unread}{last}. {time}",
  "row.verified": ", verified",
  "row.isBrand": ", brand",
  "row.unread": "{n} unread. ",
  "row.story": "View {name}'s story",
  "act.label": "Chat with {name}",
  "act.read": "Mark as read",
  "act.profile": "View profile",
  "act.report": "Report chat",
  "empty.title": "Your chats live here",
  "empty.body":
    "Follow a creator, open their profile and tap Message. Brands that book you on SokoSauti can message you here too.",
  "empty.cta": "Find creators",
  "nomatch.title": "No chats match “{q}”",
  "nomatch.body": "Search looks at names, usernames and the last message of each chat.",
  "caught.title": "You're all caught up",
  "caught.body": "No unread messages.",
  showAll: "Show all chats",
  "none.brands": "No brand chats yet",
  "none.brandsBody": "Brands that book you on SokoSauti show here.",
  "none.direct": "No direct chats yet",
  "none.community": "No community chats yet",
  "error.title": "Couldn't load your chats.",
  "error.body": "Check your connection and try again.",
  retry: "Try again",

  // A conversation
  "convo.back": "Back to chats",
  "convo.profile": "View profile",
  "convo.headA11y": "{name}{verified}{brand}, @{h}. View profile",
  "convo.handle": "@{h} · View profile",
  "convo.start": "This is the start of your conversation with {name}.",
  "convo.sync": "Messages here also reach {brand}'s SokoSauti inbox.",
  "convo.syncFailed": "Sent here, but it couldn't reach the brand's SokoSauti inbox yet.",
  "convo.ph": "Message",
  "convo.send": "Send",
  "convo.sendFailed": "Couldn't send",
  "convo.error": "Couldn't open this conversation.",
  "msg.label": "Message from {name}",
  "msg.copy": "Copy text",
  "msg.report": "Report message",
  "msg.copied": "Copied",
  "msg.reportName": "Message from {name}",
  "report.chat": "This chat",
  "report.message": "This message",
  "report.account": "@{h}'s account",

  // The stories tray
  "tray.label": "Stories",
  "tray.hint": "Stories from people you follow or who follow you show here for 24 hours.",
  "own.label": "Your story",
  "own.empty": "Add story",
  "own.add": "Add another story",
  "own.addFirst": "Add to your story",
  "own.view": "View your story",
  "own.sharing": "Sharing…",
  "own.sharingA11y": "Sharing to your story, {n} percent",
  "own.sharingSaid": "Sharing to your story",
  "own.added": "Added",
  "own.addedSaid": "Added to your story",
  "own.failed": "Not shared",
  "own.failedA11y": "Your story wasn't shared. Try again or discard",
  "own.failedSheet": "Your story wasn't shared.",
  "own.retry": "Try again",
  "own.discard": "Discard",
  "own.a11y": "Your story, {count}, latest {ago} ago",
  "tile.a11y": "{name}, {count}, {k} new",
  "tile.seen": "{name}, {count}, seen",
  "tile.video": ", latest is a video",
  "count.one": "1 story",
  "count.many": "{n} stories",
  "file.type": "Use a photo or a short video",
  "file.size": "Story must be under 40 MB",

  // Add to your story
  "add.title": "Add to your story",
  "add.discard": "Discard",
  "add.discardQ": "Discard this story?",
  "add.keep": "Keep editing",
  "add.queue": "Adds to your story · 24 hours",
  "add.after": "Plays after your {n} live stories",
  "add.afterOne": "Plays after your live story",
  "add.first": "Your story starts with this one",
  "add.captionLabel": "Caption",
  "add.caption": "Add a caption…",
  "add.left": "{n} left",
  "add.who": "Shows to people you follow and people who follow you.",
  "add.cta": "Share to your story",
  "add.heic": "This photo type can't be shown here.",
  "add.soundOn": "Sound on. Mute",
  "add.soundOff": "Sound off. Turn sound on",
} as const;

export type ChatCopyKey = keyof typeof en;

/** Swahili drafts (SPEC §5.5, §6.4, §7) for the translator pass. Not shown yet: `t` reads `en`. */
const sw: Partial<Record<ChatCopyKey, string>> = {
  title: "Gumzo",
  me: "Wasifu wako",
  "search.ph": "Tafuta gumzo",
  "search.clear": "Futa utafutaji",
  "chips.label": "Onyesha",
  "chip.all": "Zote",
  "chip.unread": "Hazijasomwa",
  "chip.brands": "Chapa",
  "chip.direct": "Moja kwa moja",
  "chip.community": "Jumuiya",
  "chip.a11y": "{label}, gumzo {n}",
  "list.label": "Gumzo",
  loading: "Inapakia gumzo",
  "row.you": "Wewe:",
  "row.hello": "Sema jambo",
  "row.brand": "Chapa",
  "row.a11y": "{name}{verified}{brand}. {unread}{last}. {time}",
  "row.verified": ", imethibitishwa",
  "row.isBrand": ", chapa",
  "row.unread": "{n} hazijasomwa. ",
  "row.story": "Tazama hadithi ya {name}",
  "act.label": "Gumzo na {name}",
  "act.read": "Weka kama imesomwa",
  "act.profile": "Tazama wasifu",
  "act.report": "Ripoti gumzo",
  "empty.title": "Gumzo zako ziko hapa",
  "empty.body":
    "Mfuate mbunifu, fungua wasifu wake kisha uguse Ujumbe. Chapa zinazokuajiri kwenye SokoSauti zinaweza kukutumia ujumbe hapa pia.",
  "empty.cta": "Tafuta wabunifu",
  "nomatch.title": "Hakuna gumzo linalolingana na “{q}”",
  "nomatch.body":
    "Utafutaji huangalia majina, majina ya watumiaji na ujumbe wa mwisho wa kila gumzo.",
  "caught.title": "Umesoma zote",
  "caught.body": "Hakuna jumbe ambazo hazijasomwa.",
  showAll: "Onyesha gumzo zote",
  "none.brands": "Bado hakuna gumzo za chapa",
  "none.brandsBody": "Chapa zinazokuajiri kwenye SokoSauti huonekana hapa.",
  "none.direct": "Bado hakuna gumzo za moja kwa moja",
  "none.community": "Bado hakuna gumzo za jumuiya",
  "error.title": "Imeshindwa kupakia gumzo zako.",
  "error.body": "Kagua mtandao wako ujaribu tena.",
  retry: "Jaribu tena",
  "convo.back": "Rudi kwenye gumzo",
  "convo.profile": "Tazama wasifu",
  "convo.headA11y": "{name}{verified}{brand}, @{h}. Tazama wasifu",
  "convo.handle": "@{h} · Tazama wasifu",
  "convo.start": "Huu ni mwanzo wa mazungumzo yako na {name}.",
  "convo.sync": "Ujumbe hapa pia unafika kwenye kikasha cha SokoSauti cha {brand}.",
  "convo.syncFailed":
    "Imetumwa hapa, lakini bado haijafika kwenye kikasha cha SokoSauti cha chapa.",
  "convo.ph": "Ujumbe",
  "convo.send": "Tuma",
  "convo.sendFailed": "Imeshindwa kutuma",
  "convo.error": "Imeshindwa kufungua mazungumzo haya.",
  "msg.label": "Ujumbe kutoka kwa {name}",
  "msg.copy": "Nakili maandishi",
  "msg.report": "Ripoti ujumbe",
  "msg.copied": "Imenakiliwa",
  "msg.reportName": "Ujumbe kutoka kwa {name}",
  "report.chat": "Gumzo hili",
  "report.message": "Ujumbe huu",
  "report.account": "Akaunti ya @{h}",
  "tray.label": "Hadithi",
  "tray.hint": "Hadithi za watu unaowafuata au wanaokufuata huonekana hapa kwa saa 24.",
  "own.label": "Hadithi yako",
  "own.empty": "Ongeza hadithi",
  "own.add": "Ongeza hadithi nyingine",
  "own.addFirst": "Ongeza kwenye hadithi yako",
  "own.view": "Tazama hadithi yako",
  "own.sharing": "Inashiriki…",
  "own.sharingA11y": "Inashiriki kwenye hadithi yako, asilimia {n}",
  "own.sharingSaid": "Inashiriki kwenye hadithi yako",
  "own.added": "Imeongezwa",
  "own.addedSaid": "Imeongezwa kwenye hadithi yako",
  "own.failed": "Haikushirikiwa",
  "own.failedA11y": "Hadithi yako haikushirikiwa. Jaribu tena au tupa",
  "own.failedSheet": "Hadithi yako haikushirikiwa.",
  "own.retry": "Jaribu tena",
  "own.discard": "Tupa",
  "own.a11y": "Hadithi yako, {count}, ya mwisho {ago} iliyopita",
  "tile.a11y": "{name}, {count}, {k} mpya",
  "tile.seen": "{name}, {count}, zimeonwa",
  "tile.video": ", ya mwisho ni video",
  "count.one": "hadithi 1",
  "count.many": "hadithi {n}",
  "file.type": "Tumia picha au video fupi",
  "file.size": "Hadithi lazima iwe chini ya MB 40",
  "add.title": "Ongeza kwenye hadithi yako",
  "add.discard": "Tupa",
  "add.discardQ": "Tupa hadithi hii?",
  "add.keep": "Endelea kuhariri",
  "add.queue": "Inaongezwa kwenye hadithi yako · saa 24",
  "add.after": "Inacheza baada ya hadithi zako {n} zilizo hewani",
  "add.afterOne": "Inacheza baada ya hadithi yako iliyo hewani",
  "add.first": "Hadithi yako inaanza na hii",
  "add.captionLabel": "Maelezo",
  "add.caption": "Ongeza maelezo…",
  "add.left": "Zimebaki {n}",
  "add.who": "Inaonekana kwa watu unaowafuata na wanaokufuata.",
  "add.cta": "Shiriki kwenye hadithi yako",
  "add.heic": "Aina hii ya picha haiwezi kuonyeshwa hapa.",
  "add.soundOn": "Sauti imewashwa. Zima",
  "add.soundOff": "Sauti imezimwa. Washa sauti",
};

export const chatCopy: {
  en: Record<ChatCopyKey, string>;
  sw: Partial<Record<ChatCopyKey, string>>;
} = { en, sw };

export type ChatCopyVars = Record<string, string | number>;

/** The `{name}` placeholders a line expects, in order. */
export function placeholders(text: string): string[] {
  return Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]!);
}

/** The English line for `key`, with its placeholders filled. */
export function t(key: ChatCopyKey, vars?: ChatCopyVars): string {
  const text: string = chatCopy.en[key];
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = vars[name];
    return v === undefined ? whole : String(v);
  });
}

/** "1 story" / "3 stories". */
export const storyCount = (n: number) => (n === 1 ? t("count.one") : t("count.many", { n }));
