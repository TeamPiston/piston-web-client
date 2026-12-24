"use client";

import { t } from "@/shared/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  forgetLastPrint,
  getPrintFinishResult,
  readLastPrintId,
  type PrintFinishStatus,
  type PrintTask,
} from "@/entities/print";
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
 * 마이페이지를 벗어난 사이 끝난 출력은 계정별로 저장해 둔 마지막 출력 id로 찾으며, 알림을 닫을 때까지 다시 보여준다.
 * 새 폴링을 만들지 않고 마이페이지의 기존 현재 출력 조회 결과만 받는다. API 모드에서만 쓴다.
 */
export function usePrintFinishNotice(apiSessionId: string | null | undefined, userId: string | undefined) {
  const [notice, setNotice] = useState<PrintFinishNotice | null>(null);
  const watching = useRef<{ id: number; artworkName?: string } | null>(null);
  const notified = useRef(new Set<number>());
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  const observe = useCallback((task: PrintTask | null, authSnapshot?: AuthSnapshot) => {
    if (task?.status === "PRINTING") {
      watching.current = { id: task.id, artworkName: task.artworkName };
      return;
    }
    if (task !== null || !apiSessionId || !userId) return;

    const lastPrintId = watching.current ? null : readLastPrintId(userId);
    const target = watching.current ?? (lastPrintId === null ? null : { id: lastPrintId, artworkName: undefined });
    watching.current = null;
    if (!target || notified.current.has(target.id)) return;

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
        artworkName: target.artworkName ?? result.artworkName ?? t("디자인 이름 확인 불가"),
        status: result.status,
        failureReason: result.failureReason,
        stoppedAt: result.stoppedAt,
      });
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (pending.current === controller) pending.current = null;
      // 서버에 없는 출력은 잊어 방문할 때마다 다시 묻지 않는다.
      if (error instanceof ApiError && error.status === 404) forgetLastPrint(userId, target.id);
      // 알림은 부가 기능이라 사용자에게 오류를 보여주지 않는다.
      console.warn("[print-finish] 출력 결과를 불러오지 못해 알림을 건너뜁니다.", error instanceof ApiError ? error.status : "network");
    });
  }, [apiSessionId, userId]);

  const dismiss = useCallback(() => {
    if (notice && userId) forgetLastPrint(userId, notice.printTaskId);
    setNotice(null);
  }, [notice, userId]);

  return { notice, observe, dismiss };
}
