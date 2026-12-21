"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { createPrintTask } from "@/entities/print";
import { useNativeDialog } from "@/shared/ui";

interface ModelContext {
  sessionId: string;
  model: { id: string; name: string; status: "SUCCEEDED" };
}

interface PrintModelButtonProps extends ModelContext {
  getCurrent: () => ModelContext | null;
  preview: ReactNode;
}

type PrintRequestState = "idle" | "pending" | "accepted" | "failed";

/** 생성된 Meshy 모델을 서버 기본 프린터로 실제 출력한다. */
export function PrintModelButton({
  model,
  getCurrent,
  preview,
}: PrintModelButtonProps) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PrintRequestState>("idle");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const title = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (!submitting.current) setOpen(false);
  };
  const { dialogRef, onCancel } = useNativeDialog({
    isOpen: open,
    onClose: close,
    initialFocusRef: closeButton,
  });

  async function submit() {
    // 다이얼로그를 연 뒤 다른 모델로 바뀌었으면 보내지 않는다.
    if (submitting.current || getCurrent()?.model.id !== model.id) return;
    submitting.current = true;
    setState("pending");
    setError("");
    try {
      await createPrintTask(model.name, undefined, { meshyTaskId: model.id });
      setState("accepted");
    } catch (cause) {
      setState("failed");
      setError(
        cause instanceof Error ? cause.message : "출력 요청에 실패했어요.",
      );
    } finally {
      submitting.current = false;
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="h-12 w-full rounded-lg bg-[#5a7bff] text-sm font-semibold text-white transition-colors hover:bg-[#4a6ee5] disabled:cursor-not-allowed disabled:bg-gray-300"
        disabled={state === "accepted"}
      >
        {state === "accepted" ? "출력 요청됨" : "출력하기"}
      </button>
      {open && (
        <dialog
          ref={dialogRef}
          onCancel={onCancel}
          aria-labelledby={title}
          className="m-auto max-h-[90dvh] w-[min(92vw,32rem)] overflow-auto rounded-2xl bg-white p-6 backdrop:bg-black/40"
        >
          <h2 id={title} className="text-lg font-bold">
            이 모델을 출력할까요?
          </h2>
          <p className="mt-2 text-sm text-gray-600">
            학교 3D 프린터에서 바로 출력이 시작돼요. 베드가 비어 있는지 확인해
            주세요.
          </p>
          <p className="mt-4 font-semibold">{model.name}</p>
          <div className="my-3 h-52">{preview}</div>
          {state === "pending" && (
            <p role="status" className="text-sm">
              출력 요청을 보내는 중이에요.
            </p>
          )}
          {state === "accepted" && (
            <p role="status" className="text-sm text-green-700">
              출력 요청이 접수됐어요. 마이페이지에서 진행 상황을 볼 수 있어요.
            </p>
          )}
          {state === "failed" && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="mt-4 flex justify-end gap-3">
            <button
              ref={closeButton}
              type="button"
              onClick={close}
              disabled={state === "pending"}
              className="rounded-lg border px-3 py-2"
            >
              닫기
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={state === "pending" || state === "accepted"}
              className="rounded-lg bg-[#5a7bff] px-3 py-2 font-semibold text-white disabled:opacity-50"
            >
              출력하기
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
