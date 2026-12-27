import { cookies } from "next/headers";
import { format } from "./format";
import { LOCALE_COOKIE, toLocale, type Locale } from "./locale";
import en from "./messages/en.json";
import ja from "./messages/ja.json";

const MESSAGES: Record<Exclude<Locale, "ko">, Record<string, string>> = { en, ja };

export async function getRequestLocale(): Promise<Locale> {
  return toLocale((await cookies()).get(LOCALE_COOKIE)?.value);
}

/** 서버 컴포넌트처럼 요청마다 언어가 다른 곳에서 쓴다. */
export function translate(locale: Locale, message: string, ...values: unknown[]): string {
  return format(locale === "ko" ? message : MESSAGES[locale][message] ?? message, values);
}

export async function localizedTitle(title: string): Promise<{ title: string }> {
  return { title: translate(await getRequestLocale(), title) };
}
