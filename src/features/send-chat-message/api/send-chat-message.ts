import { t } from "@/shared/i18n";
import { ChatInputError } from "@/entities/chat";
import { ApiAuthPreflightError, ApiError, apiClient, getServerMessage } from "@/shared/api";
import type { AuthSnapshot } from "@/shared/api/auth";
import { countValidatorCharacters } from "@/shared/lib/account-password-policy";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_CHAT_MESSAGE_LENGTH = 1000;

/** 서버가 세는 글자 수. multipart로 보내면 줄바꿈이 두 글자(CRLF)가 된다. */
export function getChatMessageLength(message: string) {
  return countValidatorCharacters(message.replace(/\r\n|\r|\n/g, "\r\n"));
}

export interface SendChatMessageInput {
  message: string;
  image?: File;
}

export interface SentChatMessage {
  chatId: string;
  jobId: null;
  reply: string;
}

// Backend PR #70 returns these exact 503 messages after rolling back the saved question.
const confirmedAiFailures = new Map([
  [t("AI 사용 크레딧이 부족해 처리할 수 없습니다. 관리자에게 알려 주세요."), t("AI 사용 크레딧이 부족해 답변을 생성하지 못했어요. 관리자에게 문의해 주세요.")],
  [t("AI 서비스 키 설정에 문제가 있습니다. 관리자에게 알려 주세요."), t("AI 서비스 설정에 문제가 있어 답변을 생성하지 못했어요. 관리자에게 문의해 주세요.")],
  [t("AI 요청이 몰려 있습니다. 잠시 후 다시 시도해 주세요."), t("AI 요청이 몰려 있어 답변을 생성하지 못했어요. 잠시 후 다시 시도해 주세요.")],
  [t("AI 서비스에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요."), t("AI 서비스에 일시적인 문제가 있어 답변을 생성하지 못했어요. 잠시 후 다시 시도해 주세요.")],
]);

export class ChatRequestError extends ApiError {
  constructor(cause: ApiError, public readonly rejected: boolean, message: string) {
    super(message, cause.status, cause.data, cause.kind);
    this.name = "ChatRequestError";
  }
}

function classifyChatError(error: ApiError): ChatRequestError {
  const { status, data, kind } = error;
  // Only the documented Nest error response may establish rejection. A proxy
  // status, malformed response or arbitrary server message cannot release a claim.
  if (kind === "http" && typeof data === "object" && data !== null &&
    "statusCode" in data && data.statusCode === status && "message" in data) {
    const message = data.message;
    if ((typeof message === "string" && message.trim() !== "") ||
      (Array.isArray(message) && message.length > 0 &&
        message.every((item: unknown) => typeof item === "string" && item.trim() !== ""))) {
      switch (status) {
        case 400:
          return new ChatRequestError(error, true, getServerMessage(error) ?? t("입력 내용을 확인한 뒤 다시 보내 주세요."));
        case 401:
          return new ChatRequestError(error, true, t("로그인 인증이 만료되었어요. 로그인 상태를 확인한 뒤 다시 보내 주세요."));
        case 403:
          return new ChatRequestError(error, true, t("채팅 요청에 필요한 권한이 없어요. 관리자에게 문의해 주세요."));
        case 429:
          return new ChatRequestError(error, true, getServerMessage(error) ?? t("채팅 요청 한도를 초과했어요. 잠시 후 다시 시도해 주세요."));
        case 503: {
          const confirmed = typeof message === "string" ? confirmedAiFailures.get(message) : undefined;
          if (confirmed) return new ChatRequestError(error, true, confirmed);
          break;
        }
      }
    }
  }

  let message = t("채팅 응답을 확인하지 못했어요.");
  if (kind === "network") message = t("네트워크 연결이 끊겼거나 응답 시간이 초과되었어요.");
  else if (kind === "response") message = t("채팅 서버의 응답을 정상적으로 읽지 못했어요.");
  else if (status === 408 || status === 504) message = t("채팅 서버의 응답 대기 시간이 초과되었어요.");
  else if (status === 503) message = t("채팅 서버를 일시적으로 사용할 수 없어요(503).");
  else if (status >= 500 && status < 600) message = t("채팅 서버 오류({0})가 발생했어요.", status);
  else if (status === 401 || status === 403) message = t("채팅 서버의 인증 또는 권한 오류가 발생했어요.");
  else if (status === 429) message = t("채팅 서버에서 요청 한도 오류(429)를 반환했어요.");
  return new ChatRequestError(error, false, message);
}

function decodeSentChatMessage(value: unknown): SentChatMessage {
  if (
    typeof value !== "object" || value === null ||
    !("chatId" in value) || typeof value.chatId !== "string" ||
    !("jobId" in value) || value.jobId !== null ||
    !("reply" in value) || typeof value.reply !== "string"
  ) {
    throw new Error("Invalid chat reply");
  }

  return { chatId: value.chatId, jobId: value.jobId, reply: value.reply };
}

/** Sends one explicit, potentially billable request. Aborting only stops the client from waiting. */
export async function sendChatMessage(
  { message, image }: SendChatMessageInput,
  { signal, authSnapshot }: { signal?: AbortSignal; authSnapshot?: AuthSnapshot } = {},
): Promise<SentChatMessage> {
  signal?.throwIfAborted();

  if (typeof message !== "string" || message.trim() === "") {
    throw new ChatInputError("message", t("채팅 메시지를 입력해 주세요."));
  }
  if (getChatMessageLength(message) > MAX_CHAT_MESSAGE_LENGTH) {
    throw new ChatInputError("message", t("채팅 메시지는 {0}자까지 보낼 수 있습니다.", MAX_CHAT_MESSAGE_LENGTH));
  }

  const body = new FormData();
  body.set("message", message);
  if (image !== undefined) {
    if (typeof File === "undefined" || !(image instanceof File) || !IMAGE_TYPES.has(image.type)) {
      throw new ChatInputError("image", t("JPEG, PNG 또는 WebP 이미지 파일만 보낼 수 있습니다."));
    }
    if (image.size > MAX_IMAGE_BYTES) {
      throw new ChatInputError("image", t("이미지는 최대 10MB까지 보낼 수 있습니다."));
    }
    body.set("image", image);
  }

  // A 307 or 308 could otherwise cause fetch to send the billable POST again.
  try {
    return await apiClient.post("/chats/messages", body, { signal, authSnapshot, redirect: "error", decode: decodeSentChatMessage });
  } catch (error) {
    if (error instanceof ApiError && !(error instanceof ApiAuthPreflightError)) {
      throw classifyChatError(error);
    }
    throw error;
  }
}
