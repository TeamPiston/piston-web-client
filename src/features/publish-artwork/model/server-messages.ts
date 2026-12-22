import { ApiError } from "@/shared/api";

/** 서버가 보낸 오류 문구. 입력 검증 오류처럼 message가 문자열 배열인 경우도 받는다. */
export function getServerMessages(cause: unknown): string[] {
  if (!(cause instanceof ApiError) || typeof cause.data !== "object" || cause.data === null) return [];
  const { message } = cause.data as { message?: unknown };
  return (Array.isArray(message) ? message : [message])
    .filter((item): item is string => typeof item === "string" && item.trim() !== "");
}
