import { t } from "@/shared/i18n";
import { ApiError } from "./client";

/**
 * 서버가 사용자에게 보여 주려고 쓴 오류 문구. 그런 문구가 아니면 null이다.
 * - 프록시가 만든 응답이 아니라 서버의 오류 형식(statusCode가 HTTP 상태와 같음)일 때만 받는다.
 * - 입력 검증 오류(필드 이름이 든 문자열 배열)와 "ThrottlerException: Too Many Requests" 같은
 *   영어 문구는 그대로 보여 줄 수 없으므로 제외한다. 화면마다 준비한 안내를 쓴다.
 */
export function readServerMessage(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.kind !== "http" || typeof error.data !== "object" || error.data === null) return null;
  const { statusCode, message } = error.data as { statusCode?: unknown; message?: unknown };
  return statusCode === error.status && typeof message === "string" && /[가-힣]/.test(message) ? message.trim() : null;
}

/** readServerMessage의 문구를 화면 언어로 돌려준다. 번역이 없으면 서버 문구 그대로다. */
export function getServerMessage(error: unknown): string | null {
  const message = readServerMessage(error);
  if (!message) return null;
  // 한도 숫자는 서버 설정에 따라 달라지므로 "하루 {0}회까지"처럼 바꿔 번역을 찾는다.
  const values: string[] = [];
  const template = message.replace(/\d+(?=[회번분])/g, (value) => `{${values.push(value) - 1}}`);
  return t(template, ...values);
}
