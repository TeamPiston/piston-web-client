"use client";

import { t } from "@/shared/i18n";
import type { PrinterConnectionCheck } from "../model/use-printer-connection-check";

const MESSAGES = {
  idle: "",
  get checking() { return t("프린터에 연결해 보는 중이에요."); },
  get unsupported() { return t("지금 서버에서는 저장 전 연결 확인을 지원하지 않아요. 저장한 뒤 목록에서 연결 상태를 확인해 주세요."); },
  get connected() { return t("프린터에 연결됐어요."); },
  get attention() { return t("주소에서 응답은 왔지만 프린터가 준비됐는지 확인하지 못했어요. 프린터 종류와 URL, 프린터 화면을 확인해 주세요."); },
  get disconnected() { return t("프린터에 연결할 수 없어요. 전원과 URL, 입력한 인증 정보를 확인해 주세요."); },
} as const;

export function PrinterConnectionCheckField({ result, onCheck }: {
  result: PrinterConnectionCheck;
  onCheck: () => void;
}) {
  const isChecking = result.status === "checking";
  const message = result.status === "failed" ? result.message : MESSAGES[result.status];
  const color = result.status === "connected" ? "text-emerald-700"
    : result.status === "disconnected" || result.status === "failed" ? "text-red-600"
    : "text-gray-600";

  return (
    <div>
      {result.status !== "unsupported" && (
        <button
          type="button"
          onClick={onCheck}
          aria-disabled={isChecking}
          className="h-[46px] w-full rounded-lg border border-gray-300 text-sm font-medium text-gray-950 transition-colors hover:bg-gray-100 aria-disabled:cursor-not-allowed aria-disabled:text-gray-500"
        >
          {isChecking ? t("확인 중…") : t("연결 확인")}
        </button>
      )}
      <p role="status" className={`text-sm leading-5 not-empty:not-first:mt-2 ${color}`}>{message}</p>
    </div>
  );
}
