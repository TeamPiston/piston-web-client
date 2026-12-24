export const LOCALES = [
  { code: "ko", label: "한국어" },
  { code: "en", label: "English" },
  { code: "ja", label: "日本語" },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];

export const LOCALE_COOKIE = "piston-locale";

export function toLocale(value: unknown): Locale {
  return value === "en" || value === "ja" ? value : "ko";
}
