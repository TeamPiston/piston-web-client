"use client";

import { getDateLocale, t } from "@/shared/i18n";
import type { PrintFinishNotice } from "../model/use-print-finish-notice";
import { BedClearedButton } from "./bed-cleared-button";

const DEFAULT_FAILURE_REASON = t("프린터에서 출력이 멈췄어요. 프린터 상태를 확인한 뒤 다시 시도해 주세요.");

const NOTICE_STYLES = {
  COMPLETED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  FAILED: "border-red-200 bg-red-50 text-red-700",
  CANCELLED: "border-gray-300 bg-white text-gray-700",
} as const;

const BUTTON_CLASS =
  "h-9 rounded-lg border border-current px-3 text-xs font-medium transition-colors hover:bg-white/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current";

function formatStoppedAt(value?: string) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString(getDateLocale(), { hour: "2-digit", minute: "2-digit", hour12: false });
  const day = date.toDateString() === new Date().toDateString() ? t("오늘") : `${date.getMonth() + 1}/${date.getDate()}`;
  return `${day} ${time}`;
}

/** 출력이 끝난 직후 마이페이지에 한 번 보여주는 안내. 실패는 role="alert", 나머지는 role="status"로 알린다. */
export function PrintFinishNoticeBanner({ notice, onDismiss, onRetry }: {
  notice: PrintFinishNotice;
  onDismiss: () => void;
  /** 실패·취소한 출력을 다시 출력할 수 있을 때만 넘긴다. */
  onRetry?: () => void;
}) {
  const stoppedAt = formatStoppedAt(notice.stoppedAt);
  const title = notice.status === "COMPLETED"
    ? t("출력이 완료됐어요.")
    : notice.status === "FAILED"
      ? t("출력에 실패했어요.")
      : t("출력이 취소됐어요.");

  return (
    <div
      role={notice.status === "FAILED" ? "alert" : "status"}
      className={`mt-6 flex items-start justify-between gap-4 rounded-2xl border px-5 py-4 text-sm ${NOTICE_STYLES[notice.status]}`}
    >
      <div className="min-w-0">
        <p className="font-semibold">{notice.artworkName}</p>
        <p className="mt-1">{title}{stoppedAt ? ` (${stoppedAt})` : ""}</p>
        {notice.status === "FAILED" && <p className="mt-1 break-words">{notice.failureReason ?? DEFAULT_FAILURE_REASON}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <BedClearedButton printTaskId={notice.printTaskId} className={BUTTON_CLASS} />
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className={BUTTON_CLASS}
          >{t("다시 출력하기")}</button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className={BUTTON_CLASS}
        >{t("닫기")}</button>
      </div>
    </div>
  );
}
