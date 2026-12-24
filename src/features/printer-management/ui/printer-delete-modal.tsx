"use client";

import { t } from "@/shared/i18n";
import { useId } from "react";
import type { Printer } from "@/entities/printer";
import { PrinterModalShell } from "./printer-modal-shell";

interface PrinterDeleteModalProps {
  printer: Pick<Printer, "id" | "name">;
  onClose: () => void;
  onConfirm: (printerId: string) => void;
  busy?: boolean;
  error?: string;
  api?: boolean;
  getFallbackFocusTargets?: () => readonly (HTMLElement | null)[];
}

export function PrinterDeleteModal({
  printer,
  onClose,
  onConfirm,
  busy = false,
  error,
  api = false,
  getFallbackFocusTargets,
}: PrinterDeleteModalProps) {
  const titleId = useId();
  const descriptionId = useId();

  return (
    <PrinterModalShell
      size="sm"
      labelledBy={titleId}
      describedBy={descriptionId}
      onClose={onClose}
      getFallbackFocusTargets={getFallbackFocusTargets}
    >
      <h2 id={titleId} className="break-words text-center text-lg font-bold text-gray-950">{t("{0}를 삭제할까요?", printer.name)}</h2>
      <p id={descriptionId} className="mt-3 text-center text-sm leading-5 text-gray-500">{t("이 프린터를 목록에서 삭제할까요? 등록 정보만 지워지고 프린터 자체에는 영향이 없어요.")}<br className="hidden sm:block" />
        {" "}{t("다시 쓰려면")}{" "}{api ? t("프린터 URL을") : t("IP 주소를")}{" "}{t("새로 입력해 등록해야 해요.")}</p>
      <ul className="mt-6 list-disc space-y-2 rounded-xl bg-[#f5f5f5] py-4 pr-4 pl-8 text-xs leading-5 text-gray-950 marker:text-gray-500">
        <li>{t("진행 중인 출력 작업은 자동으로 취소되지 않습니다")}</li>
        <li>{t("프린터를 다시 추가해야 해요")}</li>
      </ul>
      {error && <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
      <div className="mt-7 grid grid-cols-2 gap-2" aria-busy={busy}>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="h-[58px] rounded-lg border border-gray-300 bg-gray-50 text-base font-medium text-gray-500 transition-colors hover:bg-gray-100"
        >{t("취소")}</button>
        <button
          type="button"
          onClick={() => onConfirm(printer.id)}
          disabled={busy}
          className="h-[58px] rounded-lg bg-red-500 text-base font-medium text-white transition-colors hover:bg-red-600"
        >
          {busy ? t("삭제 중…") : t("삭제하기")}
        </button>
      </div>
    </PrinterModalShell>
  );
}
