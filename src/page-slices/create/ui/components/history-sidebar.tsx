"use client";

import { t } from "@/shared/i18n";
import { Pencil, Plus } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import type { ChatHistory } from "../../model/types";

interface HistorySidebarProps {
  chatHistories: ChatHistory[];
  editingHistoryId: string | null;
  editingHistoryTitle: string;
  historyTitleInputRef: React.RefObject<HTMLInputElement | null>;
  onEditTitle: (history: ChatHistory) => void;
  onNewChat: () => void;
  onSaveTitle: () => void;
  onTitleChange: (value: string) => void;
  onTitleKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

export function HistorySidebar({
  chatHistories,
  editingHistoryId,
  editingHistoryTitle,
  historyTitleInputRef,
  onEditTitle,
  onNewChat,
  onSaveTitle,
  onTitleChange,
  onTitleKeyDown,
}: HistorySidebarProps) {
  return (
    <HistorySidebarFrame>
      <button
        type="button"
        onClick={onNewChat}
        className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#5a7bff] text-sm font-semibold text-white transition-colors hover:bg-[#4a6ee5]"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />{t("새 채팅")}</button>

      <p className="mt-8 text-xs font-semibold text-gray-400">{t("이전 채팅")}</p>
      <div className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto">
        {chatHistories.map((history) => {
          const isEditing = editingHistoryId === history.id;

          return (
            <div
              key={history.id}
              onDoubleClick={() => onEditTitle(history)}
              className="rounded-lg px-3 py-2 text-sm text-gray-700"
            >
              {isEditing ? (
                <input
                  ref={historyTitleInputRef}
                  value={editingHistoryTitle}
                  onChange={(event) => onTitleChange(event.target.value)}
                  onBlur={onSaveTitle}
                  onKeyDown={onTitleKeyDown}
                  aria-label={t("채팅 제목 수정")}
                  className="w-full rounded border border-[#5a7bff] bg-white px-2 py-1 text-sm text-gray-950 outline-none"
                />
              ) : (
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{history.title}</span>
                  <button
                    type="button"
                    onClick={() => onEditTitle(history)}
                    aria-label={t("{0} 제목 수정", history.title)}
                    title={t("제목 수정")}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-950"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </HistorySidebarFrame>
  );
}

export function HistorySidebarFrame({ children }: { children: ReactNode }) {
  return (
    <aside className="flex h-full min-h-0 w-full flex-col rounded-r-2xl bg-white px-4 pb-6 pt-16 shadow-lg xl:rounded-none xl:shadow-none">
      {/* 여닫기 버튼 줄은 비워 두고, 내용은 그 아래에서 시작한다. */}
      <h2 className="sr-only">{t("채팅")}</h2>
      {children}
    </aside>
  );
}
