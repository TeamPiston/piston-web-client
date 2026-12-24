import { t } from "@/shared/i18n";
import type { ChatHistoryMessage } from "./types";

/** 대화 기록을 계정별로 나눠 저장할 때 쓰는 키. 사용자 id가 그대로 남지 않게 해시한다. */
export async function getCreateAccountScope(userId: string) {
  const input = new TextEncoder().encode("piston:create:v1:" + userId);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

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
/** 아직 시작점이 정해지지 않은 새 대화. 어떤 메시지도 여기에 속하지 않는다. */
export const DRAFT_AFTER = Number.MAX_SAFE_INTEGER;
export const draftConversation = (): ConversationMarker => ({ after: DRAFT_AFTER, id: "chat-" + crypto.randomUUID() });
const PREFIX = "piston:create:conversations:v1:";

export function conversationOf(markers: ConversationMarker[], createdAt: string) {
  const time = Date.parse(createdAt);
  let id = FIRST_CONVERSATION;
  for (const marker of markers) if (marker.after < time) id = marker.id;
  return id;
}

/** 3D 생성 답변은 늦게 저장돼도 그 생성을 요청한 메시지와 같은 대화에 둔다. */
export function groupChatsByConversation(markers: ConversationMarker[], chats: ChatHistoryMessage[]) {
  const requests = new Map(chats.flatMap((chat) =>
    chat.role === "USER" && chat.jobId ? [[chat.jobId, chat.createdAt] as const] : []));
  return new Map(chats.map((chat) => [chat.chatId,
    conversationOf(markers, (chat.jobId && requests.get(chat.jobId)) || chat.createdAt)]));
}

export function currentConversation(markers: ConversationMarker[]) {
  return markers.at(-1)?.id ?? FIRST_CONVERSATION;
}

/** 서버에 대화방 기능이 없어 이름·숨김·모델이 속한 대화도 이 브라우저에 남긴다. */
export interface ConversationMeta {
  titles: Record<string, string>;
  hidden: string[];
  /** 3D 모델 taskId → 생성을 요청할 때 열려 있던 대화 id */
  requests: Record<string, string>;
  /** 예전에 완료 시점의 대화로 남긴 기록. 요청한 대화와 다를 수 있어 다른 근거가 없을 때만 쓴다. */
  models: Record<string, string>;
}

const META_PREFIX = "piston:create:conversation-meta:v1:";

/**
 * 요청할 때 남긴 기록, 요청 메시지가 있는 대화, 예전 기록 순으로 본다. 모두 없으면 아직 불러오지 않은 옛 기록에 있을 수 있어,
 * 그 옛 기록이 모두 첫 대화일 때만 첫 대화로 보고 아니면 null(아직 모름)을 돌려준다.
 */
export function conversationOfModel(
  taskId: string, chats: ChatHistoryMessage[], markers: ConversationMarker[], meta: ConversationMeta,
  isHistoryComplete = true,
) {
  if (meta.requests[taskId]) return meta.requests[taskId];
  const request = chats.find((chat) => chat.role === "USER" && chat.jobId === taskId);
  if (request) return conversationOf(markers, request.createdAt);
  if (meta.models[taskId]) return meta.models[taskId];
  const oldest = chats.reduce((time, chat) => Math.min(time, Date.parse(chat.createdAt)), DRAFT_AFTER);
  return isHistoryComplete || markers.every((marker) => marker.after >= oldest) ? FIRST_CONVERSATION : null;
}

export function readConversationMeta(scope?: string): ConversationMeta {
  const meta: ConversationMeta = { titles: {}, hidden: [], requests: {}, models: {} };
  if (!scope) return meta;
  try {
    const value = JSON.parse(window.localStorage.getItem(META_PREFIX + scope) ?? "{}") as Partial<ConversationMeta>;
    const strings = (record: unknown) => Object.fromEntries(Object.entries(record ?? {})
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    return {
      titles: strings(value?.titles),
      hidden: Array.isArray(value?.hidden) ? value.hidden.filter((id) => typeof id === "string") : [],
      requests: strings(value?.requests),
      models: strings(value?.models),
    };
  } catch {
    return meta;
  }
}

export function saveConversationMeta(scope: string | undefined, meta: ConversationMeta) {
  if (!scope) return;
  try {
    window.localStorage.setItem(META_PREFIX + scope, JSON.stringify(meta));
  } catch {
    // 저장이 막힌 브라우저에서는 이 화면을 보는 동안만 유지한다.
  }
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
export function listConversations(
  chats: ChatHistoryMessage[], markers: ConversationMarker[], draftTitle?: string, meta?: ConversationMeta,
) {
  const conversations = new Map<string, { id: string; title: string; latest: number }>();
  const owners = groupChatsByConversation(markers, chats);
  for (const chat of chats) {
    const id = owners.get(chat.chatId) ?? FIRST_CONVERSATION;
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
    .filter(({ id }) => !meta?.hidden.includes(id))
    .sort((a, b) => b.latest - a.latest)
    .map(({ id, title }) => ({ id, title: meta?.titles[id] || title || t("새 채팅") }));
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
