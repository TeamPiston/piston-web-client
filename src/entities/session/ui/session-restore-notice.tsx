"use client";

import { t } from "@/shared/i18n";
import { useAuth } from "../model/use-auth";

const MESSAGES = {
  get "rate-limited"() { return t("요청이 많아요. 잠시 후 다시 시도해 주세요."); },
  get network() { return t("서버에 연결할 수 없어요. 네트워크를 확인하고 다시 시도해 주세요."); },
  get server() { return t("서버에 문제가 있어 로그인 상태를 확인하지 못했어요. 잠시 후 다시 시도해 주세요."); },
};

/** 저장된 로그인을 확인하지 못했을 때의 안내. 다시 시도는 사용자가 누를 때만 한다. */
export function SessionRestoreNotice() {
  const { isRestoring, restoreFailure, retryRestore } = useAuth();
  if (!restoreFailure) return null;

  return (
    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm text-gray-700">
      <p role="alert" className="break-keep text-center">{MESSAGES[restoreFailure]}</p>
      {/* disabled는 포커스를 잃게 하므로 확인 중에는 aria-disabled만 쓴다. */}
      <button
        type="button"
        onClick={retryRestore}
        aria-disabled={isRestoring}
        className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-medium text-gray-900 transition-colors hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        {isRestoring ? t("확인 중...") : t("다시 시도")}
      </button>
    </div>
  );
}
