"use client";

import { getDateLocale, t } from "@/shared/i18n";
import { CircleUserRound } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  cancelPrintTask,
  createPrintTask,
  getCurrentPrintTask,
  getPrinterDisconnectedText,
  getPrintTimeText,
  PRINT_ARTWORK_NAME,
  retryPrintTask,
  type PrintTask,
} from "@/entities/print";
import { AccountDeletionSessionChangedError, deleteCurrentAccount, useAuth } from "@/entities/session";
import { ApiAuthPreflightError, ApiError } from "@/shared/api";
import { captureAuth } from "@/shared/api/auth";
import {
  deleteMockDesign,
  fetchMockMyDesigns,
  isMockModeEnabled,
  MOCK_ACCOUNT_PROFILE,
  toggleMockDesignPublish,
} from "@/shared/mock/mock-data";
import { DemoNotice } from "@/shared/ui/demo-notice";
import { PrinterWebcam } from "@/features/printer-webcam";
import { ArtworkModelPreview } from "@/features/stl-viewer";
import { Header } from "@/widgets/header";
import { usePrintFinishNotice } from "../model/use-print-finish-notice";
import { usePrintThumbnail } from "../model/use-print-thumbnail";
import { ApiDesignSection } from "./api-design-section";
import { BedClearedButton } from "./bed-cleared-button";
import { DeleteAccountModal } from "./delete-account-modal";
import { DesignDetailModal, type MyDesign } from "./design-detail-modal";
import { PrintFinishNoticeBanner } from "./print-finish-notice";
import { PrintModelPreview } from "./print-model-preview";
import { PrintRetryApiModal } from "./print-retry-api-modal";
import { PrintRetryConfirmModal } from "./print-retry-confirm-modal";
import { ApiPrinterManagementPage, PrinterManagementPage } from "./printer-management-page";
import { PrintStatusDetailModal } from "./print-status-detail-modal";

type PrintLoadError = "auth" | "request";
type PrintResume = "none" | "awaiting-visibility" | "queued" | "refreshing" | "failed";
type PrintReads = {
  pending: AbortController | null;
  resume: PrintResume;
  isPrinting: boolean | null;
  /** 진행 중인 출력을 다시 조회할 간격(ms). 변화가 없으면 늘어난다. */
  pollDelay: number;
  /** 마지막으로 확인한 진행 상태 */
  progressKey: string | null;
};

const MIN_POLL_MS = 3000;
const MAX_POLL_MS = 10_000;

/** 남은 시간·완료 시각은 조회할 때마다 다시 계산돼 진행이 없어도 바뀌므로 비교에서 뺀다. */
function getProgressKey(task: PrintTask | null) {
  return task && JSON.stringify([task.id, task.status, task.progress, task.waitingReason, task.printerReachable]);
}

export default function MyPage() {
  return <Suspense fallback={null}><MyPageContent /></Suspense>;
}

function MyPageContent() {
  const searchParams = useSearchParams();
  const { apiSessionId, user } = useAuth();
  const isPrinterTab = searchParams.get("tab") === "printer";
  const mockPrintScenario = isMockModeEnabled() ? searchParams.get("mockPrintStatus") : null;
  const isEmptyPreview = (isMockModeEnabled() || process.env.NODE_ENV !== "production") &&
    searchParams.get("empty") === "true";

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1920px] flex-col overflow-x-clip bg-[#fbfbfb] xl:h-dvh xl:min-h-0 xl:overflow-hidden">
      <Header />
      {isPrinterTab ? (
        isMockModeEnabled() ? (
          <PrinterManagementPage
            key={isEmptyPreview ? "empty-printers" : "default-printers"}
            previewEmpty={isEmptyPreview}
          />
        ) : <ApiPrinterManagementPage />
      ) : (
        <MyProfilePage key={isMockModeEnabled() ? `${user?.id}:${mockPrintScenario}` : `${apiSessionId}:${user?.userId}`} />
      )}
    </div>
  );
}

function MyProfilePage() {
  const router = useRouter();
  const { apiSessionId, isLoggedIn, isRestoring, logout, user } = useAuth();
  const userId = user?.userId;
  const isMock = isMockModeEnabled();
  const printReads = useRef<PrintReads | null>(null);
  const deleteAccountButton = useRef<HTMLButtonElement>(null);
  const printDetailsButton = useRef<HTMLButtonElement>(null);
  const printSectionHeading = useRef<HTMLHeadingElement>(null);
  const designSectionHeading = useRef<HTMLHeadingElement>(null);
  const designDetailsButton = useRef<HTMLButtonElement>(null);
  const getDesignFocusFallback = useCallback(() => [designSectionHeading.current], []);
  const getPrintFocusFallback = useCallback(() => [printSectionHeading.current], []);
  const [printTask, setPrintTask] = useState<PrintTask | null | undefined>(undefined);
  const [selectedPrintTask, setSelectedPrintTask] = useState<PrintTask | null>(null);
  const [staleCancelledPrintId, setStaleCancelledPrintId] = useState<number | null>(null);
  const [isRetryModalOpen, setIsRetryModalOpen] = useState(false);
  const [apiRetryTarget, setApiRetryTarget] = useState<Pick<PrintTask, "id" | "artworkName"> | null>(null);
  const isApiRetrying = useRef(false);
  const [isPrintLoading, setIsPrintLoading] = useState(true);
  const [printLoadError, setPrintLoadError] = useState<PrintLoadError | null>(null);
  const [createdDesigns, setCreatedDesigns] = useState<MyDesign[] | null>(null);
  const [selectedDesign, setSelectedDesign] = useState<MyDesign | null>(null);
  const [deletionConfirmation, setDeletionConfirmation] = useState<"mock" | {
    userId: string;
    sessionId: string;
  } | null>(null);
  const deletionSessionChanged = deletionConfirmation !== null && deletionConfirmation !== "mock" &&
    (deletionConfirmation.userId !== user?.userId || deletionConfirmation.sessionId !== apiSessionId);

  const closeDesignModal = useCallback(() => setSelectedDesign(null), []);
  const { notice: printFinishNotice, observe: observePrintFinish, dismiss: dismissPrintFinish } =
    usePrintFinishNotice(apiSessionId, userId);

  useEffect(() => {
    if (!isMock) return;

    let isMounted = true;
    void fetchMockMyDesigns().then((designs) => {
      if (isMounted) {
        setCreatedDesigns(designs);
      }
    });

    return () => {
      isMounted = false;
    };
  }, [isMock]);

  const openDeleteConfirmation = () => {
    if (isMock) {
      setDeletionConfirmation("mock");
    } else if (user?.userId && apiSessionId) {
      setDeletionConfirmation({ userId: user.userId, sessionId: apiSessionId });
    }
  };

  const handleDeleteAccount = async () => {
    if (!deletionConfirmation || deletionSessionChanged) throw new AccountDeletionSessionChangedError();
    const mock = deletionConfirmation === "mock";
    if (!await deleteCurrentAccount(mock ? undefined : deletionConfirmation.sessionId)) return;
    if (mock) logout();
    setDeletionConfirmation(null);
    router.replace("/login");
  };

  const loadCurrentPrint = useCallback(async function loadCurrentPrint(resumeRefresh = false) {
    const reads = printReads.current;
    if (!reads || (!isMock && (!isLoggedIn || isRestoring || !userId || !apiSessionId))) return;

    const showAuthError = () => {
      reads.resume = "none";
      reads.isPrinting = false;
      setPrintTask(undefined);
      setSelectedPrintTask(null);
      setPrintLoadError("auth");
      setIsPrintLoading(false);
    };
    const snapshot = isMock ? undefined : captureAuth();
    if (!isMock && (!snapshot?.accessToken || snapshot.session?.id !== apiSessionId)) {
      reads.pending?.abort();
      reads.pending = null;
      showAuthError();
      return;
    }

    if (reads.pending) {
      if (resumeRefresh) reads.resume = "queued";
      return;
    }
    if (resumeRefresh) reads.resume = "refreshing";
    const controller = new AbortController();
    reads.pending = controller;
    let result: { task: PrintTask | null } | { error: PrintLoadError; authorizationDenied: boolean };
    try {
      result = { task: await getCurrentPrintTask(controller.signal, snapshot) };
    } catch (error) {
      result = {
        error: error instanceof ApiAuthPreflightError ? "auth" : "request",
        authorizationDenied: error instanceof ApiError && (error.status === 401 || error.status === 403),
      };
    }

    if (printReads.current !== reads || reads.pending !== controller || controller.signal.aborted) return;
    reads.pending = null;
    // A different tab can replace the stored session before the provider receives the storage event.
    if ((!isMock && captureAuth().session?.id !== apiSessionId) || ("error" in result && result.error === "auth")) {
      showAuthError();
      return;
    }

    const resume = reads.resume;
    const needsNewRead = resume === "queued" || resume === "awaiting-visibility";
    const hidden = !isMock && document.hidden;
    const wasPrinting = reads.isPrinting;
    if ("task" in result) reads.isPrinting = result.task?.status === "PRINTING";
    // 진행 상태가 그대로거나 조회에 실패하면 3초에서 10초까지 늦추고, 바뀌면 3초로 되돌린다.
    const progressKey = "task" in result ? getProgressKey(result.task) : reads.progressKey;
    reads.pollDelay = progressKey === reads.progressKey ? Math.min(MAX_POLL_MS, reads.pollDelay * 1.5) : MIN_POLL_MS;
    reads.progressKey = progressKey;

    if (hidden && (resume !== "none" || wasPrinting || reads.isPrinting)) {
      // A read settling while hidden cannot satisfy the next foreground refresh.
      reads.resume = "awaiting-visibility";
    } else if (needsNewRead) {
      // The newer return is still outstanding, regardless of the older result.
      reads.resume = "awaiting-visibility";
    } else if (resume !== "none" && "error" in result && !result.authorizationDenied) {
      // Keep the obligation without repeating a failed read in this visibility window.
      // A normal active-print poll can also satisfy it if that poll succeeds.
      reads.resume = "failed";
    } else {
      // A successful current read or an explicit authorization denial ends the attempt.
      // Session invalidation is handled separately above.
      reads.resume = "none";
    }

    if ("error" in result) {
      setPrintLoadError(result.error);
    } else {
      const { task } = result;
      setPrintTask(task);
      setSelectedPrintTask((selectedTask) =>
        selectedTask && selectedTask.id === task?.id ? task : null,
      );
      setPrintLoadError(null);
      // 진행 중이던 출력이 사라진 순간에만 결과를 한 번 조회해 알린다(API 모드).
      if (!isMock) observePrintFinish(task, snapshot);
    }
    setIsPrintLoading(false);

    // Only a newer return queued behind this read may request another GET now.
    // A transient failure alone waits for the next hide/return or existing active poll.
    if (needsNewRead && !hidden) void loadCurrentPrint(true);
  }, [apiSessionId, isLoggedIn, isMock, isRestoring, observePrintFinish, userId]);

  const refreshPrint = useCallback(() => void loadCurrentPrint(), [loadCurrentPrint]);

  useEffect(() => {
    const reads: PrintReads = {
      pending: null, resume: "none", isPrinting: null, pollDelay: MIN_POLL_MS, progressKey: null,
    };
    printReads.current = reads;
    const initialLoadId = window.setTimeout(() => {
      void loadCurrentPrint();
    }, 0);

    return () => {
      window.clearTimeout(initialLoadId);
      printReads.current = null;
      reads.pending?.abort();
    };
  }, [loadCurrentPrint]);

  useEffect(() => {
    const reads = printReads.current;
    if (!reads || (isMock && printTask?.status !== "PRINTING") ||
      (!isMock && (!isLoggedIn || isRestoring || !userId || !apiSessionId))) return;

    // API visibility events may arrive before React commits the latest response.
    // Initialize a re-established scope from this mount's last known status.
    if (!isMock && reads.isPrinting === null) reads.isPrinting = printTask?.status === "PRINTING";
    const isPrinting = () => isMock ? printTask?.status === "PRINTING" : reads.isPrinting === true;
    let pollingId: number | null = null;
    let active = true;
    const stopPolling = () => {
      if (pollingId === null) return;
      window.clearInterval(pollingId);
      pollingId = null;
    };
    const schedulePolling = (delay: number) => {
      const id = window.setInterval(() => {
        if (pollingId !== id || (!isMock && (document.hidden || !isPrinting()))) return;
        void loadCurrentPrint().then(() => {
          // Mock의 가상 진행률은 서버 요청이 없으므로 3초를 유지한다.
          if (isMock || pollingId !== id || reads.pollDelay === delay) return;
          stopPolling();
          schedulePolling(reads.pollDelay);
        });
      }, delay);
      pollingId = id;
    };
    const startPolling = () => {
      if (!active || pollingId !== null) return;
      reads.pollDelay = MIN_POLL_MS;
      schedulePolling(MIN_POLL_MS);
    };
    const handleVisibilityChange = () => {
      if (!active || printReads.current !== reads) return;
      if (document.hidden) {
        if (isPrinting() || reads.resume !== "none") reads.resume = "awaiting-visibility";
        stopPolling();
      } else {
        if (reads.resume === "awaiting-visibility") void loadCurrentPrint(true);
        if (isPrinting()) startPolling();
        else stopPolling();
      }
    };

    if (isMock) startPolling();
    else {
      document.addEventListener("visibilitychange", handleVisibilityChange);
      handleVisibilityChange();
    }
    return () => {
      active = false;
      stopPolling();
      if (!isMock) document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [apiSessionId, isLoggedIn, isMock, isRestoring, loadCurrentPrint, printTask?.status, userId]);

  const confirmApiRetry = async () => {
    const reads = printReads.current;
    if (!apiRetryTarget || !reads || isApiRetrying.current) return;
    const snapshot = captureAuth();
    if (!snapshot.accessToken || snapshot.session?.id !== apiSessionId) {
      throw new ApiAuthPreflightError(t("로그인 상태를 확인할 수 없습니다."));
    }

    isApiRetrying.current = true;
    try {
      const nextPrintTask = await retryPrintTask(apiRetryTarget, snapshot);
      // 세션이 바뀐 뒤 도착한 응답은 화면에 반영하지 않는다.
      if (printReads.current === reads && captureAuth().session?.id === apiSessionId) {
        reads.isPrinting = nextPrintTask.status === "PRINTING";
        setPrintTask(nextPrintTask);
        setPrintLoadError(null);
        dismissPrintFinish();
      }
      setApiRetryTarget(null);
    } finally {
      isApiRetrying.current = false;
      // 성공이든 실패든 서버의 현재 출력을 다시 읽는다(GET). 재출력 요청은 자동으로 반복하지 않는다.
      if (printReads.current === reads) void loadCurrentPrint(true);
    }
  };

  // 카메라를 보여주는 동안에는 썸네일이 필요 없다.
  const thumbnailUrl = usePrintThumbnail(printTask && !showsLiveCamera(printTask.status) ? printTask.source : undefined);
  const displayProfile = isMock && (!user || user.id === "admin") ? MOCK_ACCOUNT_PROFILE : user;
  const getPrintModelUrl = (task: PrintTask) => {
    if (!isMock || task.modelUrl) return task.modelUrl;

    const design = createdDesigns?.find(({ title }) => title === task.artworkName);
    return design?.stlUrl ??
      (task.artworkName === PRINT_ARTWORK_NAME ? "/models/pencil-holder.stl" : "/models/cube.stl");
  };

  return (
    <>
      <main className="no-scrollbar mx-auto flex min-h-[calc(100dvh-var(--header-height))] w-full max-w-[1264px] flex-1 flex-col px-4 py-10 sm:px-8 xl:max-w-none xl:px-[max(2rem,calc((100%-75rem)/2))] xl:h-[calc(100dvh-var(--header-height))] xl:min-h-0 xl:flex-none xl:overflow-y-auto">
        <section className="flex flex-col gap-6 rounded-2xl border border-gray-300 bg-white px-6 py-7 sm:flex-row sm:items-center sm:justify-between sm:px-10">
          <div className="flex min-w-0 items-center gap-6">
            <CircleUserRound
              className="h-14 w-14 shrink-0 text-[#5a7bff]"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-gray-950">{displayProfile?.name}</h1>
              <p className="mt-1 text-sm text-gray-500">{displayProfile?.email}</p>
              <p className="mt-1 text-xs text-gray-400">{t("프린터는 한 번에 하나만 출력할 수 있어요.")}</p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              onClick={() => router.push("/mypage?tab=printer")}
              className="h-11 flex-auto sm:flex-none rounded-lg border border-gray-300 px-3 text-sm font-medium whitespace-nowrap text-gray-950 transition-colors hover:bg-gray-50 sm:px-4"
            >{t("프린터 관리")}</button>
            <button
              type="button"
              onClick={logout}
              className="h-11 flex-auto sm:flex-none rounded-lg border border-gray-300 px-3 text-sm font-medium whitespace-nowrap text-gray-500 transition-colors hover:bg-gray-50 sm:px-4"
            >{t("로그아웃")}</button>
            <button
              type="button"
              ref={deleteAccountButton}
              onClick={openDeleteConfirmation}
              className="h-11 flex-auto sm:flex-none rounded-lg border border-gray-300 px-3 text-sm font-medium whitespace-nowrap text-red-500 transition-colors hover:bg-red-50 sm:px-4"
            >{t("회원탈퇴")}</button>
          </div>
        </section>

        {printFinishNotice && (
          <PrintFinishNoticeBanner
            key={printFinishNotice.printTaskId}
            notice={printFinishNotice}
            onDismiss={dismissPrintFinish}
            onRetry={canRetryApiPrint(printFinishNotice.status) && printTask !== undefined && printTask?.status !== "PRINTING"
              ? () => setApiRetryTarget({ id: printFinishNotice.printTaskId, artworkName: printFinishNotice.artworkName })
              : undefined}
          />
        )}
        {printTask === undefined && (
          <PrintLoadState
            error={printLoadError}
            isLoading={isPrintLoading}
            onRetry={() => {
              setIsPrintLoading(true);
              void loadCurrentPrint();
            }}
          />
        )}
        {isMock && printTask?.persistenceWarning && (
          <p className="mt-2 text-sm text-gray-600" role="status">
            {printTask.persistenceWarning === "snapshot-removed"
              ? t("출력 상태를 저장하지 못했어요. 이 탭에서는 변경 사항이 유지되며, 새로고침하면 작업이 복원되지 않아요.")
              : t("출력 상태를 저장하지 못했어요. 새로고침하면 이전 출력 상태가 다시 표시될 수 있어요.")}
          </p>
        )}
        {(printTask === null || printTask?.status === "EMPTY") && <EmptyPrintState />}
        {printTask && printTask.status !== "EMPTY" && (
          <PrintStatusSection
            modelUrl={getPrintModelUrl(printTask)}
            thumbnailUrl={thumbnailUrl}
            printTask={printTask}
            headingRef={printSectionHeading}
            detailsButtonRef={printDetailsButton}
            onSelect={() => setSelectedPrintTask(printTask)}
            onRetry={isMock
              ? () => setIsRetryModalOpen(true)
              : canRetryApiPrint(printTask.status) ? () => setApiRetryTarget(printTask) : undefined}
          />
        )}
        {isMock ? (
          <CreatedDesignSection
            designs={createdDesigns}
            headingRef={designSectionHeading}
            onSelect={(design, button) => {
              designDetailsButton.current = button;
              setSelectedDesign(design);
            }}
          />
        ) : <ApiDesignSection onPrintClose={refreshPrint} />}
      </main>
      {isMock && (
        <DesignDetailModal
          design={selectedDesign}
          returnFocusRef={designDetailsButton}
          getFallbackFocusTargets={getDesignFocusFallback}
          onClose={closeDesignModal}
          onDelete={(designId) => {
            void deleteMockDesign(designId);
            setCreatedDesigns((designs) => designs?.filter((design) => design.id !== designId) ?? null);
            setSelectedDesign(null);
          }}
          onPrint={async (artworkName) => {
            const nextPrintTask = await createPrintTask(artworkName);
            setPrintTask(nextPrintTask);
          }}
          onTogglePublished={(designId) => {
            void toggleMockDesignPublish(designId).then((nextDesign) => {
              if (!nextDesign) {
                return;
              }

              setCreatedDesigns((designs) =>
                designs?.map((design) => design.id === designId ? nextDesign : design) ?? null,
              );
              setSelectedDesign((design) => design?.id === designId ? nextDesign : design);
            });
          }}
        />
      )}
      {selectedPrintTask && (
        <PrintStatusDetailModal
          printTask={selectedPrintTask}
          returnFocusRef={printDetailsButton}
          getFallbackFocusTargets={getPrintFocusFallback}
          modelUrl={getPrintModelUrl(selectedPrintTask)}
          thumbnailUrl={thumbnailUrl}
          filamentRemaining={selectedPrintTask.filamentRemaining ?? t("정보 없음")}
          isCancelledWithStaleStatus={selectedPrintTask.id === staleCancelledPrintId}
          onClose={() => setSelectedPrintTask(null)}
          onCancel={async () => {
            const cancelled = await cancelPrintTask(selectedPrintTask.id);
            let nextPrintTask: PrintTask | null;
            try {
              nextPrintTask = cancelled ?? await getCurrentPrintTask();
            } catch {
              // 취소는 끝났으므로 취소 실패로 알리지 않는다. 최신 상태는 기존 주기 조회가 다시 받아 온다.
              setStaleCancelledPrintId(selectedPrintTask.id);
              return;
            }
            setPrintTask(nextPrintTask);
            setSelectedPrintTask(null);
            setPrintLoadError(null);
          }}
        />
      )}
      {isMock && printTask && isRetryModalOpen && isFailedPrint(printTask.status) && (
        <PrintRetryConfirmModal
          printTask={printTask}
          onClose={() => setIsRetryModalOpen(false)}
          onConfirm={async () => {
            const nextPrintTask = await retryPrintTask(printTask);
            setPrintTask(nextPrintTask);
            setIsRetryModalOpen(false);
            setPrintLoadError(null);
          }}
        />
      )}
      {!isMock && apiRetryTarget && (
        <PrintRetryApiModal
          artworkName={apiRetryTarget.artworkName}
          getFallbackFocusTargets={getPrintFocusFallback}
          onClose={() => setApiRetryTarget(null)}
          onConfirm={confirmApiRetry}
        />
      )}
      <DeleteAccountModal
        isOpen={deletionConfirmation !== null}
        returnFocusRef={deleteAccountButton}
        blockedMessage={deletionSessionChanged ? new AccountDeletionSessionChangedError().message : undefined}
        onClose={() => setDeletionConfirmation(null)}
        onConfirm={handleDeleteAccount}
      />
    </>
  );
}

/** 실제 프린터로 출력 중이거나 실패했을 때는 모델 그림 대신 프린터 카메라를 보여준다(실패 원인을 눈으로 확인). */
function showsLiveCamera(status: PrintTask["status"]) {
  return !isMockModeEnabled() && (status === "PRINTING" || status === "FAILED");
}

const CARD_BUTTON_CLASS =
  "rounded-xl border border-gray-300 px-4 py-2 text-sm text-gray-700 transition-colors hover:bg-gray-50";

function PrintStatusSection({
  detailsButtonRef,
  headingRef,
  modelUrl,
  onSelect,
  onRetry,
  printTask,
  thumbnailUrl,
}: {
  detailsButtonRef: React.RefObject<HTMLButtonElement | null>;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  modelUrl?: string;
  onSelect: () => void;
  onRetry?: () => void;
  printTask: PrintTask;
  thumbnailUrl?: string;
}) {
  const isFailed = isFailedPrint(printTask.status);
  const isCompleted = printTask.status === "COMPLETED";
  // 끝난 출력물을 치웠다고 확인해야 서버가 다음 출력을 시작한다. Mock에는 실제 프린터가 없다.
  const canConfirmBedCleared = !isMockModeEnabled() && (isFailed || isCompleted);
  const progress = Math.min(100, Math.max(0, printTask.progress));
  const timeText = getPrintTimeText(printTask);
  const remainingText = timeText.detail ? `${timeText.summary} · ${timeText.detail}` : timeText.summary;
  const disconnectedText = getPrinterDisconnectedText(printTask);
  const content = (
    <PrintStatusCardContent
      isCompleted={isCompleted}
      isFailed={isFailed}
      printTask={printTask}
      progress={progress}
      remainingText={remainingText}
    />
  );

  return (
    <section className="mt-12">
      <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold text-gray-950">{t("내 출력")}</h2>
      <DemoNotice isVisible={isMockModeEnabled()} className="mt-2">
        <p>{t("화면에 표시된 출력 상태는 데모 데이터예요. 실제 프린터는 작동하지 않습니다.")}</p>
      </DemoNotice>
      {!isMockModeEnabled() && <p className="mt-2 text-sm text-gray-500">{t("프린터 상태를 실시간으로 보여줘요.")}</p>}
      {disconnectedText && (
        <p role="status" className="mt-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {disconnectedText}
        </p>
      )}
      <article className="mt-6 flex w-full flex-col gap-6 rounded-2xl border border-gray-300 bg-white p-6 sm:flex-row sm:items-center sm:p-7">
        {showsLiveCamera(printTask.status) ? (
          <PrinterWebcam className="aspect-video w-full shrink-0 sm:w-[480px]" />
        ) : <div className="h-40 w-full shrink-0 overflow-hidden rounded-xl bg-[#f6f6f6] sm:w-40">
          <PrintModelPreview
            key={printTask.id}
            modelUrl={modelUrl}
            modelVersion={printTask.modelVersion}
            thumbnailUrl={thumbnailUrl}
            static
          />
        </div>}
        {isFailed ? (
          <div className="min-w-0 flex-1">{content}</div>
        ) : (
          <button
            type="button"
            ref={detailsButtonRef}
            onClick={onSelect}
            aria-label={t("{0} 출력 현황 상세 보기", printTask.artworkName)}
            className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5C7CFF]"
          >
            {content}
          </button>
        )}
        {(canConfirmBedCleared || (isFailed && onRetry)) && (
          <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
            {canConfirmBedCleared && <BedClearedButton key={printTask.id} printTaskId={printTask.id} className={CARD_BUTTON_CLASS} />}
            {isFailed && onRetry && (
              <button type="button" onClick={onRetry} className={CARD_BUTTON_CLASS}>{t("다시 출력하기")}</button>
            )}
          </div>
        )}
      </article>
    </section>
  );
}

function PrintStatusCardContent({
  isCompleted,
  isFailed,
  printTask,
  progress,
  remainingText,
}: {
  isCompleted: boolean;
  isFailed: boolean;
  printTask: PrintTask;
  progress: number;
  remainingText: string;
}) {
  const isCancelled = printTask.status === "CANCELLED" || printTask.status === "CANCELED";
  const badgeText = isFailed
    ? isCancelled ? t("출력 취소") : t("출력 실패")
    : isCompleted ? t("출력 완료") : t("출력 중");
  const badgeClass = isFailed
    ? "bg-red-50 text-red-500"
    : isCompleted ? "bg-emerald-50 text-emerald-500" : "bg-blue-50 text-blue-500";
  const progressClass = isFailed
    ? "bg-red-500"
    : isCompleted ? "bg-emerald-400" : "bg-[#5a7bff]";

  return (
    <span className="block min-w-0">
      <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${badgeClass}`}>
        <span aria-hidden="true">●</span>
        {badgeText}
      </span>
      <span className="mt-4 block text-xl font-bold text-gray-950">{printTask.artworkName}</span>
      {printTask.modelVersion && (
        <span className="mt-1 block text-xs text-gray-500">{t("모델 버전 {0}", printTask.modelVersion.id)}</span>
      )}
      <span className="mt-4 flex items-center justify-between gap-4">
        <span className="text-lg font-bold text-gray-950">{progress}%</span>
        {isFailed ? (
          <span className="min-w-0 text-right text-xs text-gray-500">
            {getPrintFailureSummary(printTask)}
          </span>
        ) : (
          <span className="text-xs text-gray-500">{remainingText}</span>
        )}
      </span>
      <span className="mt-3 block h-2 overflow-hidden rounded-full bg-gray-200">
        <span
          className={`block h-full rounded-full transition-[width] ${progressClass}`}
          style={{ width: `${progress}%` }}
        />
      </span>
    </span>
  );
}

function isFailedPrint(status: PrintTask["status"]) {
  return status === "FAILED" || status === "ERROR" || status === "CANCELLED" || status === "CANCELED";
}

/** API 모드에서는 실패·취소한 출력만 다시 출력할 수 있다. */
function canRetryApiPrint(status: PrintTask["status"]) {
  return status === "FAILED" || status === "CANCELLED" || status === "CANCELED";
}

function getPrintFailureSummary(printTask: PrintTask) {
  const reason = printTask.failureReason ??
    (printTask.status === "CANCELLED" || printTask.status === "CANCELED" ? t("출력 취소") : t("출력 실패"));
  const stoppedAt = formatStoppedTime(printTask.stoppedAt);

  return `${reason} · ${stoppedAt ? t("{0} 중단", stoppedAt) : t("중단 시각 정보 없음")}`;
}

function formatStoppedTime(value?: string) {
  if (!value) {
    return null;
  }

  const timeMatch = value.match(/(?:^|T)(\d{2}:\d{2})/);
  if (timeMatch) {
    return timeMatch[1];
  }

  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(getDateLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(timestamp);
}

function PrintLoadState({
  error,
  isLoading,
  onRetry,
}: {
  error: PrintLoadError | null;
  isLoading: boolean;
  onRetry: () => void;
}) {
  const message = {
    auth: t("로그인 상태를 확인하지 못했어요"),
    request: t("출력 상태를 불러오지 못했어요"),
  };
  return (
    <section className="mt-24 flex min-h-[315px] flex-col items-center justify-center rounded-2xl bg-[#f6f6f6] px-6 text-center">
      <h2 className="text-xl font-bold text-gray-950">
        {error ? message[error] : t("출력 상태를 불러오는 중이에요")}
      </h2>
      {error && (
        <button
          type="button"
          onClick={onRetry}
          disabled={isLoading}
          className="mt-8 h-12 rounded-lg border border-gray-300 bg-white px-6 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
        >{t("다시 시도")}</button>
      )}
    </section>
  );
}

function CreatedDesignSection({
  designs,
  headingRef,
  onSelect,
}: {
  designs: MyDesign[] | null;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onSelect: (design: MyDesign, button: HTMLButtonElement) => void;
}) {
  return (
    <section className="mt-14 pb-12">
      <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold text-gray-950">{t("내가 만든 디자인")}</h2>
      {designs === null && <p role="status" className="mt-6 text-sm text-gray-500">{t("디자인을 불러오는 중이에요.")}</p>}
      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        {designs?.map((design) => (
          <button
            key={design.id}
            type="button"
            onClick={(event) => onSelect(design, event.currentTarget)}
            aria-label={t("{0} 상세 보기", design.title)}
            className="overflow-hidden rounded-2xl border border-gray-300 bg-white text-left transition-shadow hover:shadow-md"
          >
            <div className="relative h-40 overflow-hidden bg-[#f6f6f6] p-3">
              <div className="absolute inset-0">
                <ArtworkModelPreview
                  stlUrl={design.stlUrl}
                  variant="detail-compact"
                  showFullscreenControl={false}
                  static
                />
              </div>
              <span
                className={[
                  "relative z-10 inline-flex items-center gap-1 rounded-full border bg-white px-3 py-1 text-xs font-medium",
                  design.isPublished
                    ? "border-blue-100 text-[#5a7bff]"
                    : "border-gray-200 text-gray-500",
                ].join(" ")}
              >
                <span aria-hidden="true">•</span>
                {design.isPublished ? t("Feed 공개") : t("비공개")}
              </span>
            </div>
            <div className="border-t border-gray-100 px-5 py-4">
              <h3 className="truncate text-base font-bold text-gray-950">{design.title}</h3>
              <p className="mt-2 text-xs text-gray-400">
                {design.createdAt} · {design.printCount > 0 ? t("{0}회 출력", design.printCount) : t("아직 출력 안 함")}
              </p>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

function EmptyPrintState() {
  return (
    <section className="mt-24 flex min-h-[315px] flex-col items-center justify-center rounded-2xl bg-[#f6f6f6] px-6 text-center">
      <h2 className="text-xl font-bold text-gray-950">{t("진행 중인 출력이 없어요")}</h2>
      <p className="mt-3 text-sm text-gray-500">{t("직접 만들어도 되고, Feed에서 다른 사람이 만든 디자인을 골라도 돼요.")}</p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Link
          href="/create"
          className="flex h-12 items-center justify-center rounded-lg bg-[#5a7bff] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#4a6ee5]"
        >{t("새 디자인 만들기")}</Link>
        <Link
          href="/feed"
          className="flex h-12 items-center justify-center rounded-lg border border-gray-300 bg-white px-6 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50"
        >{t("Feed에서 디자인 찾아보기")}</Link>
      </div>
    </section>
  );
}
