import { cookies } from "next/headers";
import { LOCALE_COOKIE, toLocale, translate, type Locale } from "./index";

export async function getRequestLocale(): Promise<Locale> {
  return toLocale((await cookies()).get(LOCALE_COOKIE)?.value);
}

export async function localizedTitle(title: string): Promise<{ title: string }> {
  return { title: translate(await getRequestLocale(), title) };
}
