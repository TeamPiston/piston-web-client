"use client";

import { t } from "@/shared/i18n";
import { Search } from "lucide-react";

interface FeedSearchInputProps {
  value: string;
  onChange: (value: string) => void;
}

export function FeedSearchInput({ value, onChange }: FeedSearchInputProps) {
  return (
    <div className="mb-6 h-12 w-full max-w-[400px] shrink-0">
      <div className="flex w-full h-full items-center justify-between rounded-[20px] bg-white pl-6 pr-6 py-2 shadow-sm ring-1 ring-black/[0.04] opacity-100 rotate-0">
        <input
          type="text"
          aria-label={t("작품 검색")}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t("검색어를 입력하세요.")}
          className="h-full w-full bg-transparent text-xs text-gray-700 placeholder:text-gray-300 focus:outline-none"
        />
        <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-gray-400" strokeWidth={2.5} />
      </div>
    </div>
  );
}
