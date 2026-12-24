"use client";

import { Globe } from "lucide-react";
import { getLocale, LOCALES, setLocale, t, toLocale } from "@/shared/i18n";

export function LanguageSelect() {
  return (
    <label className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white py-1 pl-2 pr-1 text-gray-600 focus-within:border-[#5a7bff]">
      <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
      <select
        aria-label={t("언어 선택")}
        defaultValue={getLocale()}
        onChange={(event) => setLocale(toLocale(event.target.value))}
        className="cursor-pointer bg-transparent text-sm outline-none"
      >
        {LOCALES.map(({ code, label }) => (
          <option key={code} value={code}>{label}</option>
        ))}
      </select>
    </label>
  );
}
