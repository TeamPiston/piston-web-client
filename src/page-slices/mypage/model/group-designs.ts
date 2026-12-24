import { t } from "@/shared/i18n";
import {
  conversationOf, conversationOfModel, FIRST_CONVERSATION,
  type ChatHistoryMessage, type ConversationMarker, type ConversationMeta,
} from "@/entities/chat";

export interface DesignGroup<T> {
  id: string;
  title: string;
  /** 오래된 것부터. 생성 화면의 버전 번호와 같은 순서다. */
  designs: T[];
}

/** 생성 화면과 같은 기준으로 모델을 대화별로 묶는다. 최근에 만든 대화가 앞에 온다. */
export function groupDesigns<T extends { taskId: string }>(
  oldestFirst: T[], chats: ChatHistoryMessage[], markers: ConversationMarker[], meta: ConversationMeta,
): DesignGroup<T>[] {
  const ordered = [...chats].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const groups = new Map<string, DesignGroup<T>>();
  for (const design of [...oldestFirst].reverse()) {
    const id = conversationOfModel(design.taskId, ordered, markers, meta) ?? FIRST_CONVERSATION;
    let group = groups.get(id);
    if (!group) {
      const request = ordered.find((chat) => chat.role === "USER" && chat.message.trim() &&
        conversationOf(markers, chat.createdAt) === id);
      const title = meta.titles[id] || request?.message.trim() ||
        (id === FIRST_CONVERSATION ? t("이전에 만든 디자인") : t("이름 없는 채팅"));
      group = { id, title, designs: [] };
      groups.set(id, group);
    }
    group.designs.unshift(design);
  }
  return Array.from(groups.values());
}
