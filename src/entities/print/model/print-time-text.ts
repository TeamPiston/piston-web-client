import { t } from "@/shared/i18n";
import type { PrintTask, PrintWaitingReason } from "./print";

const WAITING_TEXT: Record<PrintWaitingReason, string> = {
  PRINTER_BUSY: t("프린터가 다른 출력을 하고 있어서 기다리는 중이에요."),
  BED_NOT_CLEARED: t("앞 출력물을 치웠다는 확인을 기다리는 중이에요."),
  PRINTER_OFFLINE: t("프린터에 연결되지 않아 기다리는 중이에요."),
};

/**
 * 마이페이지 카드·상세 모달과 Create의 출력 중 안내가 함께 쓰는 시간 문구.
 * 서버가 준 남은 시간과 완료 시각을 그대로 쓰고, 값이 없을 때의 문구만 정한다.
 * 아직 프린터로 보내지 못했으면 남은 시간 대신 기다리는 이유를 보여준다.
 */
export function getPrintTimeText(
  { status, remainingMinutes, estimatedEndTime, waitingReason }:
    Pick<PrintTask, "status" | "remainingMinutes" | "estimatedEndTime" | "waitingReason">,
): { summary: string; detail?: string } {
  if (status === "COMPLETED") {
    return { summary: estimatedEndTime ? estimatedEndTime.replace(/완료 예정$/, t("완료")) : "" };
  }
  if (status !== "PRINTING") return { summary: estimatedEndTime };
  if (waitingReason) return { summary: WAITING_TEXT[waitingReason] };
  if (remainingMinutes >= 1) {
    return { summary: t("약 {0}분 남음", remainingMinutes), detail: estimatedEndTime || t("완료 시간 확인 중") };
  }
  return { summary: estimatedEndTime ? t("곧 완료돼요") : t("남은 시간 계산 중") };
}
