"use client";

import { t } from "@/shared/i18n";
import { useEffect, useRef, useState } from "react";
import type { RegisteredPrinter } from "@/entities/printer";
import { useAuth } from "@/entities/session";
import { ApiError, getServerMessage } from "@/shared/api";
import { captureAuth } from "@/shared/api/auth";
import { checkPrinterConnection, type PrinterConnection } from "../api/printer-connection";
import {
  createPrinterPayload, needsStoredCredential, validatePrinterDraft, type RegisteredPrinterDraft,
} from "./registered-printer-draft";

export type PrinterConnectionCheck =
  | { status: "idle" | "checking" | "unsupported" | PrinterConnection }
  | { status: "failed"; message: string };

function getCheckError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 400) return getServerMessage(error) ?? t("입력한 내용을 확인해 주세요. 너무 길거나 형식이 맞지 않는 항목이 있어요.");
    if (error.status === 401) return t("로그인 상태를 확인하지 못했어요. 다시 시도해 주세요. 계속되면 다시 로그인해 주세요.");
    if (error.status === 429) return t("연결 확인을 너무 자주 요청했어요. 잠시 후 다시 시도해 주세요.");
    if (error.kind === "network") return t("서버에 연결할 수 없어요. 네트워크를 확인해 주세요.");
  }
  return t("연결을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.");
}

export function usePrinterConnectionCheck(printer: RegisteredPrinter | null) {
  const { apiSessionId } = useAuth();
  const [result, setResult] = useState<PrinterConnectionCheck>({ status: "idle" });
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  /** A result only describes the settings it was requested with. */
  const reset = () => {
    pending.current?.abort();
    pending.current = null;
    setResult((current) => current.status === "unsupported" ? current : { status: "idle" });
  };

  const check = async (draft: RegisteredPrinterDraft) => {
    if (pending.current) return;
    // The server requires a name but does not use it, so checking works before one is entered.
    const target = {
      ...draft,
      name: t("연결 확인"),
      apiKey: draft.removeApiKey ? "" : draft.apiKey,
      accessCode: draft.removeAccessCode ? "" : draft.accessCode,
    };
    if (!validatePrinterDraft(target)) {
      setResult({ status: "failed", message: t("프린터 종류와 HTTP 또는 HTTPS 주소를 확인해 주세요.") });
      return;
    }
    if (needsStoredCredential(draft, printer)) {
      const label = draft.type === "bambu" ? t("접근 코드") : t("API 키");
      setResult({
        status: "failed",
        message: t("저장된 {0}는 불러올 수 없어 지금은 확인할 수 없어요. 새로 입력해 확인하거나, 저장한 뒤 목록에서 연결 상태를 확인해 주세요.", label),
      });
      return;
    }
    const auth = captureAuth();
    if (!auth.session || auth.session.id !== apiSessionId) {
      setResult({ status: "failed", message: getCheckError(new ApiError("", 401, null)) });
      return;
    }

    const controller = new AbortController();
    pending.current = controller;
    setResult({ status: "checking" });
    let next: PrinterConnectionCheck;
    try {
      next = { status: await checkPrinterConnection(createPrinterPayload(target), auth, controller.signal) };
    } catch (error: unknown) {
      // Servers released before this endpoint existed answer 404.
      next = error instanceof ApiError && error.status === 404
        ? { status: "unsupported" }
        : { status: "failed", message: getCheckError(error) };
    }
    if (pending.current !== controller) return;
    pending.current = null;
    setResult(next);
  };

  return { result, check, reset };
}
