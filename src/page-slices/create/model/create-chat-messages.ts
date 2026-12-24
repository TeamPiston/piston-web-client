import { t } from "@/shared/i18n";
import type { ChatHistoryMessage } from "@/entities/chat";
import type { ChatMessage } from "./types";

export interface SubmittedInput {
  message: ChatMessage;
  kind: "chat" | "text" | "image";
  knownUserIds: string[];
  replyId?: string;
  taskId?: string;
  canonicalId?: string;
}

export function supportedMessageImageUrl(value: string) {
  if (/\s|\\/.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

function toMessage(chat: ChatHistoryMessage): ChatMessage {
  return {
    id: chat.chatId,
    role: chat.role === "USER" ? "user" : "assistant",
    content: chat.message,
    ...(chat.imageUrl ? { images: [{ url: chat.imageUrl, name: t("전송된 이미지") }] } : {}),
  };
}

/** The POST identifies an assistant row, not its user row. Only use a matching
 * adjacent USER row after that reply actually appears in canonical history.
 * Meshy input can be linked only by an exact, confirmed task identifier.
 */
export function reconcileSubmittedInputs(inputs: SubmittedInput[], chats: ChatHistoryMessage[]) {
  const claimed = new Set<string>();
  return inputs.flatMap((input): SubmittedInput[] => {
    let canonical = input.canonicalId ? chats.find(({ chatId }) => chatId === input.canonicalId) : undefined;
    if (!canonical && input.replyId) {
      const replyIndex = chats.findIndex(({ chatId, role }) => chatId === input.replyId && role === "ASSISTANT");
      const candidate = chats[replyIndex - 1];
      if (candidate?.role === "USER" && candidate.message === input.message.content &&
        (input.message.images?.length || !candidate.imageUrl)) canonical = candidate;
    }
    if (!canonical && input.taskId) {
      const matches = chats.filter((chat) => chat.role === "USER" && chat.jobId === input.taskId &&
        !input.knownUserIds.includes(chat.chatId));
      if (matches.length === 1) canonical = matches[0];
    }
    if (!canonical || canonical.role !== "USER" || claimed.has(canonical.chatId) ||
      input.knownUserIds.includes(canonical.chatId)) return [input];

    claimed.add(canonical.chatId);
    const hasCanonicalImage = !!canonical.imageUrl && supportedMessageImageUrl(canonical.imageUrl);
    if ((canonical.message === input.message.content || !input.message.content) &&
      (!input.message.images?.length || hasCanonicalImage)) return [];
    // Preserve the actual submitted prompt or local image where the server only
    // stores a generic label or omits the attachment URL. Keep it session-local.
    return [{
      ...input,
      canonicalId: canonical.chatId,
      knownUserIds: [],
      message: hasCanonicalImage ? { ...input.message, images: undefined } : input.message,
    }];
  });
}

export function mergeCreateChatMessages(chats: ChatHistoryMessage[], replies: ChatMessage[], inputs: SubmittedInput[]): ChatMessage[] {
  const canonical = chats.map(toMessage);
  const byId = new Map(canonical.map((message) => [message.id, message]));
  const overlays = new Map(inputs.filter(({ canonicalId }) => canonicalId).map((input) => [input.canonicalId, input]));
  const beforeReply = new Map<string, ChatMessage[]>();
  const trailing: ChatMessage[] = [];
  const fallbackReplies = new Map(replies.map((reply) => [reply.id, reply]));
  for (const input of inputs) {
    if (input.canonicalId && byId.has(input.canonicalId)) continue;
    if (input.replyId && byId.has(input.replyId)) {
      const before = beforeReply.get(input.replyId) ?? [];
      beforeReply.set(input.replyId, [...before, input.message]);
    } else {
      trailing.push(input.message);
      const reply = input.replyId && fallbackReplies.get(input.replyId);
      if (reply) {
        trailing.push(reply);
        fallbackReplies.delete(reply.id);
      }
    }
  }
  return [
    ...canonical.flatMap((message) => {
      const overlay = overlays.get(message.id)?.message;
      return [
        ...(beforeReply.get(message.id) ?? []),
        overlay ? { ...message, content: overlay.content || message.content, images: overlay.images ?? message.images } : message,
      ];
    }),
    ...trailing,
    ...fallbackReplies.values(),
  ];
}
