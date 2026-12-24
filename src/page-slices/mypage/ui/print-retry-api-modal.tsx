"use client";

import { t } from "@/shared/i18n";
import { useId, useRef, useState } from "react";
import { ApiAuthPreflightError, ApiError } from "@/shared/api";
import { useNativeDialog } from "@/shared/ui/use-native-dialog";

interface PrintRetryApiModalProps {
  artworkName: string;
  getFallbackFocusTargets?: () => readonly (HTMLElement | null)[];
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

const UNCERTAIN_MESSAGE =
  t("출력이 시작됐는지 확인하지 못했어요. 중복 출력을 막기 위해 다시 보내지 않았어요. 창을 닫고 현재 출력 상태를 먼저 확인해 주세요.");

/** API 모드 재출력 확인. 옵션은 서버가 처음 요청대로 재사용하므로 고르지 않는다. */
export function PrintRetryApiModal({ artworkName, getFallbackFocusTargets, onClose, onConfirm }: PrintRetryApiModalProps) {
  const submitting = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ message: string; uncertain: boolean } | null>(null);

  const handleClose = () => {
    if (!submitting.current) onClose();
  };
  const { dialogRef, onCancel } = useNativeDialog({
    onClose: handleClose, initialFocusRef: closeButton, getFallbackFocusTargets,
  });

  const handleConfirm = async () => {
    // 상태가 다시 그려지기 전의 연속 클릭도 막는다. 접수 여부가 불확실하면 이 창에서는 다시 보내지 않는다.
    if (submitting.current || failure?.uncertain) return;
    submitting.current = true;
    setIsSubmitting(true);
    setFailure(null);
    try {
      await onConfirm();
    } catch (error) {
      setFailure(describeFailure(error));
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-describedby={`${titleId}-description`}
      aria-labelledby={titleId}
      aria-modal="true"
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none items-center justify-center bg-transparent p-4 backdrop:bg-black/45 open:flex"
      onCancel={onCancel}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <section className="max-h-full w-full max-w-[480px] overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
        <h2 id={titleId} className="text-lg font-bold text-gray-950">{t("다시 출력할까요?")}</h2>
        <p className="mt-3 break-words text-sm font-semibold text-gray-900">{artworkName}</p>
        <p id={`${titleId}-description`} className="mt-1 text-sm leading-6 text-gray-600">{t("같은 모델·옵션으로 다시 출력합니다. 확인을 누르면 실제 프린터에서 바로 출력이 시작되니 베드가 비어 있는지 확인해 주세요.")}</p>
        {failure && <p className="mt-3 break-words text-sm text-red-600" role="alert">{failure.message}</p>}
        <div className="mt-6 grid grid-cols-2 gap-2">
          <button
            type="button"
            ref={closeButton}
            onClick={handleClose}
            disabled={isSubmitting}
            className="h-12 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
          >{t("닫기")}</button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={isSubmitting || failure?.uncertain}
            className="h-12 rounded-xl bg-[#5C7CFF] text-sm font-bold text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? t("출력 요청 중...") : t("다시 출력하기")}
          </button>
        </div>
      </section>
    </dialog>
  );
}

function describeFailure(error: unknown) {
  if (error instanceof ApiAuthPreflightError) return { message: error.message, uncertain: false };
  if (error instanceof ApiError && error.kind === "http") {
    const data = error.data;
    const message = typeof data === "object" && data !== null && "message" in data &&
      typeof data.message === "string" && data.message.trim() ? data.message : null;
    // 4xx와 서버가 이유를 밝힌 503은 작업이 만들어지지 않은 거절이다.
    if (error.status < 500 || (error.status === 503 && message)) {
      return { message: message ?? error.message, uncertain: false };
    }
  }
  return { message: UNCERTAIN_MESSAGE, uncertain: true };
}
