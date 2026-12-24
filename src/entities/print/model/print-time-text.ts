import { t } from "@/shared/i18n";
import type { PrintTask } from "./print";

/**
 * 마이페이지 카드·상세 모달과 Create의 출력 중 안내가 함께 쓰는 시간 문구.
 * 서버가 준 남은 시간과 완료 시각을 그대로 쓰고, 값이 없을 때의 문구만 정한다.
 */
export function getPrintTimeText(
  { status, remainingMinutes, estimatedEndTime }: Pick<PrintTask, "status" | "remainingMinutes" | "estimatedEndTime">,
): { summary: string; detail?: string } {
  if (status === "COMPLETED") {
    return { summary: estimatedEndTime ? estimatedEndTime.replace(/완료 예정$/, t("완료")) : "" };
  }
  if (status !== "PRINTING") return { summary: estimatedEndTime };
  if (remainingMinutes >= 1) {
    return { summary: t("약 {0}분 남음", remainingMinutes), detail: estimatedEndTime || t("완료 시간 확인 중") };
  }
  return { summary: estimatedEndTime ? t("곧 완료돼요") : t("남은 시간 계산 중") };
}
