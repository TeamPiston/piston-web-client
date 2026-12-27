import { format } from "./format";
import { LOCALE_COOKIE, toLocale, type Locale } from "./locale";

export { LOCALES, LOCALE_COOKIE, toLocale, type Locale } from "./locale";

type Messages = Record<string, string>;

// 서버에서는 항상 한국어다. 브라우저에서는 모듈을 불러올 때 쿠키를 읽고, 언어를 바꾸면 새로고침한다.
const selected: Locale = typeof document === "undefined"
  ? "ko"
  : toLocale(document.cookie.match(new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`))?.[1]);

// 모듈을 불러올 때 t()를 부르는 상수가 있어, 번역을 다 받은 뒤에 이 모듈을 쓰는 코드가 실행되게 기다린다.
// 한국어는 아무것도 받지 않는다.
const messages = selected === "ko" ? null : await loadMessages(selected);

// 번역을 받지 못하면 화면이 비지 않도록 한국어로 보여 준다. 언어 메뉴에서 다시 고르면 새로고침하며 다시 받는다.
const current: Locale = messages ? selected : "ko";
if (current !== selected) document.documentElement.lang = current;

async function loadMessages(locale: Exclude<Locale, "ko">): Promise<Messages | null> {
  try {
    return (await (locale === "en" ? import("./messages/en.json") : import("./messages/ja.json"))).default;
  } catch {
    return null;
  }
}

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
  return format(messages?.[message] ?? message, values);
}
