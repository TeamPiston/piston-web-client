"use client";

import { Box, X } from "lucide-react";
import { useEffect } from "react";
import { getPrintTimeText, type PrintTask } from "@/entities/print";
import { isMockModeEnabled } from "@/shared/mock/mock-data";
import { DemoNotice } from "@/shared/ui/demo-notice";

interface PrintInProgressModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenMyPage: () => void;
  printTask: PrintTask;
}

export function PrintInProgressModal({
  isOpen,
  onClose,
  onOpenMyPage,
  printTask,
}: PrintInProgressModalProps) {
  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const printerName = printTask.printerName?.trim() || "프린터";
  const timeText = getPrintTimeText(printTask);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        aria-labelledby="print-in-progress-title"
        aria-modal="true"
        className="w-full max-w-[420px] rounded-3xl bg-white p-6 shadow-2xl sm:p-7"
        role="dialog"
      >
        <div className="relative pt-5 text-center">
          <h2 id="print-in-progress-title" className="text-lg font-semibold text-gray-950">
            지금은 출력할 수 없어요
          </h2>
          <p className="mt-2 text-sm leading-6 text-gray-500">
            프린터는 한 번에 하나만 출력할 수 있어요.
            <br />
            먼저 시작한 출력이 끝나면 다시 시도해 주세요.
          </p>
          <button
            type="button"
            onClick={onClose}
            aria-label="출력 중 안내 닫기"
            title="닫기"
            className="absolute -right-3 -top-3 rounded-full p-2 hover:bg-gray-100 text-gray-400 transition-colors hover:text-gray-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <DemoNotice isVisible={isMockModeEnabled()} className="mt-4">
          <p>데모 출력은 시뮬레이션이에요. 실제 프린터는 작동하지 않습니다.</p>
        </DemoNotice>

        <div className="mt-6 flex items-center gap-4 rounded-lg bg-gray-50 p-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-white text-gray-400" aria-hidden="true">
            <Box className="h-6 w-6" strokeWidth={1.6} />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-gray-950 [word-break:keep-all] [overflow-wrap:anywhere]">
              {printerName}에서 {printTask.artworkName} 출력 중
            </p>
            <p className="mt-1 text-xs text-gray-400">
              {timeText.detail ? `${timeText.summary} · ${timeText.detail}` : timeText.summary}
            </p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-12 rounded-xl border border-gray-200 text-sm font-medium text-gray-500 transition-colors hover:bg-gray-50"
          >
            닫기
          </button>
          <button
            type="button"
            onClick={onOpenMyPage}
            className="h-12 rounded-xl bg-[#5a7bff] text-sm font-semibold text-white transition-colors hover:bg-[#4a6ee5]"
          >
            출력 상황 보기
          </button>
        </div>
      </section>
    </div>
  );
}
