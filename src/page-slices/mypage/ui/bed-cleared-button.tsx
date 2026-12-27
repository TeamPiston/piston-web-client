"use client";

import { t } from "@/shared/i18n";
import { useRef, useState } from "react";
import { confirmPrintBedCleared } from "@/entities/print";
import { getServerMessage } from "../model/server-message";

type Confirmation = { status: "idle" | "pending" | "done" } | { status: "failed"; message: string };

/** 버튼이 사라져도 키보드 위치를 잃지 않게 결과 문구로 포커스를 옮긴다. */
const focusOnMount = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

/** 끝난 출력물을 판에서 치웠다고 서버에 알리는 버튼과 그 결과. 출력마다 key를 다르게 준다. */
export function BedClearedButton({ printTaskId, className }: { printTaskId: number; className: string }) {
  const submitting = useRef(false);
  const [confirmation, setConfirmation] = useState<Confirmation>({ status: "idle" });

  const confirm = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setConfirmation({ status: "pending" });
    try {
      await confirmPrintBedCleared(printTaskId);
      setConfirmation({ status: "done" });
    } catch (error) {
      // 같은 확인을 다시 보내도 결과가 같으므로 실패하면 다시 누를 수 있게 둔다.
      setConfirmation({
        status: "failed",
        message: getServerMessage(error) ?? t("출력물을 치웠다고 알리지 못했어요. 잠시 후 다시 시도해 주세요."),
      });
    } finally {
      submitting.current = false;
    }
  };

  if (confirmation.status === "done") {
    return <p ref={focusOnMount} role="status" tabIndex={-1} className="max-w-48 text-xs text-gray-500">{t("출력물을 치웠다고 확인했어요.")}</p>;
  }
  return (
    <>
      <button
        type="button"
        onClick={() => void confirm()}
        disabled={confirmation.status === "pending"}
        className={`${className} disabled:cursor-not-allowed disabled:opacity-50`}
      >{t("출력물을 치웠어요")}</button>
      {confirmation.status === "failed" && <p role="alert" className="max-w-48 break-words text-xs text-red-500">{confirmation.message}</p>}
    </>
  );
}
