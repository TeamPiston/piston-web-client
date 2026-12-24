import en from "./messages/en.json";
import ja from "./messages/ja.json";
import { LOCALE_COOKIE, toLocale, type Locale } from "./locale";

export { LOCALES, LOCALE_COOKIE, toLocale, type Locale } from "./locale";

const MESSAGES: Record<Exclude<Locale, "ko">, Record<string, string>> = { en, ja };

// 서버에서는 항상 한국어다. 브라우저에서는 모듈을 불러올 때 쿠키를 읽고, 언어를 바꾸면 새로고침한다.
const current: Locale = typeof document === "undefined"
  ? "ko"
  : toLocale(document.cookie.match(new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`))?.[1]);

export function getLocale(): Locale {
  return current;
}

export function setLocale(locale: Locale): void {
  document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`;
  window.location.reload();
}

const DATE_LOCALES: Record<Locale, string> = { ko: "ko-KR", en: "en-US", ja: "ja-JP" };

export function getDateLocale(): string {
  return DATE_LOCALES[current];
}

/** 한국어 문장이 곧 키다. 번역이 없으면 한국어를 그대로 보여 준다. {0}, {1}은 값으로 바꾼다. */
export function t(message: string, ...values: unknown[]): string {
  return translate(current, message, ...values);
}

/** 서버 컴포넌트처럼 요청마다 언어가 다른 곳에서 쓴다. */
export function translate(locale: Locale, message: string, ...values: unknown[]): string {
  const text = locale === "ko" ? message : MESSAGES[locale][message] ?? message;
  return values.length === 0
    ? text
    : text.replace(/\{(\d+)\}/g, (match, index) => Number(index) in values ? String(values[Number(index)] ?? "") : match);
}
