import type { ChatHistoryMessage } from "@/entities/chat";

/**
 * 서버는 계정의 모든 메시지를 한 줄로 돌려주고 대화방 구분이 없다. 그래서 '새 채팅'을 누르거나
 * 대화를 바꾼 시점을 이 브라우저에 남기고, 그 뒤의 메시지를 해당 대화로 묶는다.
 */
export interface ConversationMarker {
  /** 이 시각(서버 메시지 기준)보다 뒤의 메시지가 id 대화에 속한다. */
  after: number;
  id: string;
}

export const FIRST_CONVERSATION = "first";
const PREFIX = "piston:create:conversations:v1:";

export function conversationOf(markers: ConversationMarker[], createdAt: string) {
  const time = Date.parse(createdAt);
  let id = FIRST_CONVERSATION;
  for (const marker of markers) if (marker.after < time) id = marker.id;
  return id;
}

export function currentConversation(markers: ConversationMarker[]) {
  return markers.at(-1)?.id ?? FIRST_CONVERSATION;
}

const latestTime = (chats: ChatHistoryMessage[]) =>
  chats.reduce((time, chat) => Math.max(time, Date.parse(chat.createdAt)), 0);

/** 늦게 확인된 메시지는 직전 대화에 남도록 id 대화의 시작점을 뒤로 옮긴다. */
export function moveBoundary(markers: ConversationMarker[], chats: ChatHistoryMessage[], id: string) {
  const latest = latestTime(chats);
  return markers.map((marker) => marker.id === id ? { ...marker, after: Math.max(marker.after, latest) } : marker);
}

/** 지금까지 받은 메시지 뒤부터는 id 대화로 이어 간다. */
export function openConversation(markers: ConversationMarker[], chats: ChatHistoryMessage[], id: string) {
  const latest = latestTime(chats);
  return [...markers.filter((marker) => marker.after < latest), { after: latest, id }];
}

/** 최근 대화가 위에 온다. 지금 대화는 아직 비어 있어도 보여 준다. */
export function listConversations(chats: ChatHistoryMessage[], markers: ConversationMarker[], draftTitle?: string) {
  const conversations = new Map<string, { id: string; title: string; latest: number }>();
  for (const chat of chats) {
    const id = conversationOf(markers, chat.createdAt);
    const item = conversations.get(id) ?? { id, title: "", latest: 0 };
    if (!item.title && chat.role === "USER") item.title = chat.message.trim();
    item.latest = Math.max(item.latest, Date.parse(chat.createdAt));
    conversations.set(id, item);
  }
  const current = currentConversation(markers);
  const active = conversations.get(current) ?? { id: current, title: "", latest: Number.MAX_SAFE_INTEGER };
  if (!active.title && draftTitle) active.title = draftTitle;
  conversations.set(current, active);
  return Array.from(conversations.values())
    .sort((a, b) => b.latest - a.latest)
    .map(({ id, title }) => ({ id, title: title || "새 채팅" }));
}

export function readConversationMarkers(scope?: string): ConversationMarker[] {
  if (!scope) return [];
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(PREFIX + scope) ?? "[]");
    return Array.isArray(value)
      ? value.filter((item): item is ConversationMarker =>
          typeof item?.after === "number" && typeof item?.id === "string")
      : [];
  } catch {
    return [];
  }
}

export function saveConversationMarkers(scope: string | undefined, markers: ConversationMarker[]) {
  if (!scope) return;
  try {
    window.localStorage.setItem(PREFIX + scope, JSON.stringify(markers));
  } catch {
    // 저장이 막힌 브라우저에서는 이 화면을 보는 동안만 구분한다.
  }
}
