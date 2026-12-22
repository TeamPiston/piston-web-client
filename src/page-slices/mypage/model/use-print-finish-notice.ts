"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getPrintFinishResult, type PrintFinishStatus, type PrintTask } from "@/entities/print";
import { ApiError } from "@/shared/api";
import { captureAuth, type AuthSnapshot } from "@/shared/api/auth";

export interface PrintFinishNotice {
  printTaskId: number;
  artworkName: string;
  status: PrintFinishStatus;
  failureReason?: string;
  stoppedAt?: string;
}

/**
 * 진행 중이던 출력이 "현재 출력 없음"으로 바뀌는 순간을 한 번 감지해, 그 출력의 결과를 한 번만 읽어 알린다.
 * 새 폴링을 만들지 않고 마이페이지의 기존 현재 출력 조회 결과만 받는다. API 모드에서만 쓴다.
 */
export function usePrintFinishNotice(apiSessionId: string | null | undefined) {
  const [notice, setNotice] = useState<PrintFinishNotice | null>(null);
  const watching = useRef<{ id: number; artworkName: string } | null>(null);
  const notified = useRef(new Set<number>());
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  const observe = useCallback((task: PrintTask | null, authSnapshot?: AuthSnapshot) => {
    if (task?.status === "PRINTING") {
      watching.current = { id: task.id, artworkName: task.artworkName };
      return;
    }
    if (task !== null || !watching.current) return;

    const target = watching.current;
    watching.current = null;
    if (notified.current.has(target.id) || !apiSessionId) return;

    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    void getPrintFinishResult(target.id, controller.signal, authSnapshot).then((result) => {
      // 세션이 바뀐 뒤 늦게 도착한 응답은 버린다.
      if (controller.signal.aborted || pending.current !== controller) return;
      pending.current = null;
      if (!result || captureAuth().session?.id !== apiSessionId) return;
      notified.current.add(target.id);
      setNotice({
        printTaskId: target.id,
        artworkName: target.artworkName,
        status: result.status,
        failureReason: result.failureReason,
        stoppedAt: result.stoppedAt,
      });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (pending.current === controller) pending.current = null;
      // 알림은 부가 기능이라 사용자에게 오류를 보여주지 않는다.
      console.warn("[print-finish] 출력 결과를 불러오지 못해 알림을 건너뜁니다.", error instanceof ApiError ? error.status : "network");
    });
  }, [apiSessionId]);

  const dismiss = useCallback(() => setNotice(null), []);

  return { notice, observe, dismiss };
}
