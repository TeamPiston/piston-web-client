import { ApiError } from "@/shared/api";

/**
 * 서버가 거절한 이유(본문 message). 4xx와 이유를 밝힌 503만 사용자에게 그대로 보여줄 수 있다.
 * 500의 "Internal server error" 같은 문구나 통신 오류는 null이다.
 */
export function getServerMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.kind !== "http" || (error.status >= 500 && error.status !== 503)) return null;
  const { data } = error;
  return typeof data === "object" && data !== null && "message" in data &&
    typeof data.message === "string" && data.message.trim() ? data.message : null;
}
