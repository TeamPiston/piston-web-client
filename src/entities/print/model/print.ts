import { getDateLocale, t } from "@/shared/i18n";
import { apiClient } from "@/shared/api";
import type { AuthSnapshot } from "@/shared/api/auth";
import {
  cancelMockPrint,
  createMockPrintTask,
  fetchMockPrintStatus,
  isMockModeEnabled,
  retryMockPrint,
  withMockFallback,
  type MockPrintModelVersion,
  type MockPrintPersistenceWarning,
} from "@/shared/mock/mock-data";

export const PRINT_USER_ID = "demo-user";
export const PRINT_ARTWORK_NAME = t("육각형 연필꽂이");

export type PrintStatus =
  | "PRINTING"
  | "COMPLETED"
  | "FAILED"
  | "ERROR"
  | "CANCELLED"
  | "CANCELED"
  | "EMPTY";

/** 서버가 출력을 프린터로 보내기 전에 기다리는 이유. */
export type PrintWaitingReason = "PRINTER_BUSY" | "BED_NOT_CLEARED" | "PRINTER_OFFLINE";

export type PrintModelVersion = MockPrintModelVersion;

export interface PrintTask {
  id: number;
  userId: string;
  artworkName: string;
  modelUrl?: string;
  modelVersion?: PrintModelVersion;
  printerId?: string;
  printerName?: string;
  persistenceWarning?: MockPrintPersistenceWarning;
  printingMethod?: string;
  filamentRemaining?: string;
  failureReason?: string;
  stoppedAt?: string;
  status: PrintStatus;
  progress: number;
  remainingMinutes: number;
  estimatedEndTime: string;
  createdAt: string;
  /** 서버가 이번 조회에서 프린터에 닿았는지. 프린터로 보내기 전이거나 끝난 작업, Mock이면 null. */
  printerReachable?: boolean | null;
  /** 서버가 마지막으로 프린터 상태를 받은 시각(ISO) */
  syncedAt?: string;
  /** 프린터로 보내기 전에 기다리는 이유. 기다리지 않거나 모르는 값이면 null. */
  waitingReason?: PrintWaitingReason | null;
  /** 출력한 원본 모델. 서버가 글로 만든 모델이거나 Mock이면 없다. */
  source?: PrintSource;
}

/** 내 Meshy 작업 id와 Feed 공개 작품 id 중 하나만 있다. */
export type PrintSource = { meshyTaskId: string } | { artworkId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function optionalString(...values: unknown[]) {
  return values.find((value): value is string => typeof value === "string");
}

function unwrapResponse(value: unknown) {
  if (!isRecord(value) || !("data" in value)) {
    return value;
  }

  return value.data;
}

/** 처음 요청한 출력 옵션(requestOptions)에서 어떤 모델을 출력했는지 읽는다. */
function parsePrintSource(options: unknown): PrintSource | undefined {
  if (!isRecord(options)) return undefined;
  const { artworkId, meshyTaskId } = options;
  if (typeof artworkId === "string" && artworkId) return { artworkId };
  if (typeof meshyTaskId === "string" && meshyTaskId) return { meshyTaskId };
  return undefined;
}

function parseWaitingReason(value: unknown): PrintWaitingReason | null {
  return value === "PRINTER_BUSY" || value === "BED_NOT_CLEARED" || value === "PRINTER_OFFLINE" ? value : null;
}

/** 서버가 ISO 시각으로 주면 "오늘 23:47 완료 예정"처럼 읽기 쉽게 바꾼다. 이미 문장이면 그대로 둔다. */
function formatEndTime(value: unknown) {
  const text = String(value ?? "");
  const date = /^\d{4}-\d{2}-\d{2}T/.test(text) ? new Date(text) : null;
  if (!date || Number.isNaN(date.getTime())) return text;
  const time = date.toLocaleTimeString(getDateLocale(), { hour: "2-digit", minute: "2-digit", hour12: false });
  const day = date.toDateString() === new Date().toDateString() ? t("오늘") : `${date.getMonth() + 1}/${date.getDate()}`;
  return t("{0} {1} 완료 예정", day, time);
}

function normalizePrintTask(value: unknown): PrintTask | null {
  const candidate = unwrapResponse(value);

  if (!isRecord(candidate)) {
    return null;
  }

  if (typeof candidate.id !== "number" && typeof candidate.id !== "string") {
    return null;
  }

  const id = Number(candidate.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }

  const status = candidate.status;
  if (
    status !== "PRINTING" &&
    status !== "COMPLETED" &&
    status !== "FAILED" &&
    status !== "ERROR" &&
    status !== "CANCELLED" &&
    status !== "CANCELED" &&
    status !== "EMPTY"
  ) {
    return null;
  }

  const progress = Math.min(100, Math.max(0, Number(candidate.progress ?? 0)));

  return {
    id,
    userId: String(candidate.userId ?? PRINT_USER_ID),
    artworkName: optionalString(candidate.artworkName)?.trim() || t("디자인 이름 확인 불가"),
    modelUrl: optionalString(candidate.modelUrl ?? candidate.stlUrl),
    printerName: optionalString(candidate.printerName),
    printingMethod: optionalString(candidate.printingMethod),
    filamentRemaining: optionalString(candidate.filamentRemaining),
    failureReason: optionalString(
      candidate.failureReason,
      candidate.failureMessage,
      candidate.errorReason,
      candidate.errorMessage,
      candidate.stopReason,
    ),
    stoppedAt: optionalString(
      candidate.stoppedAt,
      candidate.failedAt,
      candidate.failureAt,
      candidate.endedAt,
      candidate.updatedAt,
    ),
    status,
    progress: Number.isNaN(progress) ? 0 : progress,
    remainingMinutes: Number(candidate.remainingMinutes ?? 0),
    estimatedEndTime: formatEndTime(candidate.estimatedEndTime),
    createdAt: String(candidate.createdAt ?? ""),
    printerReachable: typeof candidate.printerReachable === "boolean" ? candidate.printerReachable : null,
    syncedAt: optionalString(candidate.syncedAt),
    waitingReason: parseWaitingReason(candidate.waitingReason),
    source: parsePrintSource(candidate.requestOptions),
  };
}

/** 프린터 연결이 끊겨 진행률이 멈춰 있으면 안내 문구, 아니면 null. */
export function getPrinterDisconnectedText(task: Pick<PrintTask, "status" | "printerReachable" | "syncedAt">, now = Date.now()) {
  if (task.status !== "PRINTING" || task.printerReachable !== false) return null;
  const syncedAt = task.syncedAt ? Date.parse(task.syncedAt) : NaN;
  const minutes = Number.isFinite(syncedAt) ? Math.max(0, Math.round((now - syncedAt) / 60_000)) : null;
  const when = minutes === null ? t("마지막으로 받은") : minutes < 1 ? t("방금 전") : t("{0}분 전", minutes);
  return t("프린터와 연결이 끊겼어요. 진행률과 남은 시간은 {0} 상태예요. 출력은 프린터에서 계속되고 있을 수 있어요.", when);
}

const LAST_PRINT_KEY = "piston:last-print:v1:";

/** 끝난 뒤에도 결과를 조회할 수 있게 계정별 마지막 출력 id만 저장한다. 저장소를 못 써도 출력에는 영향이 없다. */
function rememberLastPrint({ id, userId }: PrintTask) {
  // 응답에 계정 정보가 없으면 누구의 출력인지 알 수 없으므로 저장하지 않는다.
  if (userId === PRINT_USER_ID) return;
  try {
    if (readLastPrintId(userId) !== id) window.localStorage.setItem(LAST_PRINT_KEY + userId, String(id));
  } catch {
    // 결과 안내는 부가 기능이라 저장 실패를 알리지 않는다.
  }
}

export function readLastPrintId(userId: string): number | null {
  try {
    const id = Number(window.localStorage.getItem(LAST_PRINT_KEY + userId));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

/** 그사이 새 출력을 시작했다면 새 출력의 id는 지우지 않는다. */
export function forgetLastPrint(userId: string, printTaskId: number) {
  if (readLastPrintId(userId) !== printTaskId) return;
  try {
    window.localStorage.removeItem(LAST_PRINT_KEY + userId);
  } catch {
    // 지우지 못하면 다음 방문에 결과가 한 번 더 보일 뿐이다.
  }
}

/** 세부 출력 설정. 생략한 값은 서버가 QIDI 기본값(0.20mm Standard·PLA)을 쓴다. */
export interface PrintSettings {
  layerHeight?: number;
  infillDensity?: number;
  infillPattern?: string;
  wallLoops?: number;
  topLayers?: number;
  bottomLayers?: number;
  /** support가 true일 때만 적용된다. */
  supportType?: "tree" | "normal";
  brim?: "auto" | "none" | "outer";
  ironing?: boolean;
  nozzleTemp?: number;
  bedTemp?: number;
  /** 컬러 출력: 탁한 색도 같은 계열의 Box 색으로 칠한다. */
  vividColors?: boolean;
}

export interface PrintTarget {
  meshyTaskId?: string;
  /** Feed 공개 작품 id. meshyTaskId 대신 다른 사람이 공개한 모델을 출력한다. */
  artworkId?: string;
  printerId?: string;
  colorMode?: "single" | "multi";
  /** Box 칸 번호(0~3). 단색 출력에만 적용된다. */
  slot?: number;
  /** Meshy 모델의 가장 긴 변(mm, 20~340). 생략하면 서버가 80으로 처리한다. */
  sizeMm?: number;
  /** true면 자동 서포트를 넣는다. 생략하면 넣지 않는다. */
  support?: boolean;
  settings?: PrintSettings;
}

/** 출력 전 예상 시간 계산 결과(POST·GET /api/prints/estimate). */
export type PrintEstimate =
  | { status: "pending" }
  | { status: "done"; estimatedSeconds: number | null; filamentGrams: number | null }
  | { status: "failed"; message: string };

const finiteOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function decodePrintEstimate(value: unknown): PrintEstimate & { id: string } {
  if (typeof value !== "object" || value === null) throw new Error(t("예상 시간 응답 형식이 올바르지 않습니다."));
  const data = value as Record<string, unknown>;
  if (typeof data.id !== "string") throw new Error(t("예상 시간 응답 형식이 올바르지 않습니다."));
  if (data.status === "done") {
    return { id: data.id, status: "done", estimatedSeconds: finiteOrNull(data.estimatedSeconds), filamentGrams: finiteOrNull(data.filamentGrams) };
  }
  if (data.status === "failed") {
    return { id: data.id, status: "failed", message: typeof data.message === "string" ? data.message : t("예상 시간을 계산하지 못했어요.") };
  }
  if (data.status === "pending") return { id: data.id, status: "pending" };
  throw new Error(t("예상 시간 응답 형식이 올바르지 않습니다."));
}

/**
 * 출력과 같은 설정으로 서버가 슬라이싱만 해서 예상 시간과 필라멘트 양을 계산한다.
 * 수 분 걸릴 수 있어 끝날 때까지 몇 초마다 다시 확인한다. slot은 시간에 영향이 없어 보내지 않는다.
 */
export async function estimatePrint(
  target: Omit<PrintTarget, "slot">,
  { signal, intervalMs = 3000, timeoutMs = 15 * 60_000 }: { signal?: AbortSignal; intervalMs?: number; timeoutMs?: number } = {},
): Promise<Exclude<PrintEstimate, { status: "pending" }>> {
  const { settings, support, ...rest } = target;
  const body = {
    ...rest,
    ...(support ? { support: true } : {}),
    ...(settings && Object.keys(settings).length > 0 ? { settings } : {}),
  };
  let result = await apiClient.post("/api/prints/estimate", body, { signal, decode: decodePrintEstimate });
  const deadline = Date.now() + timeoutMs;
  while (result.status === "pending") {
    if (Date.now() > deadline) return { status: "failed", message: t("예상 시간 계산이 너무 오래 걸려요. 잠시 후 다시 시도해 주세요.") };
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, intervalMs);
      signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    });
    result = await apiClient.get(`/api/prints/estimate/${encodeURIComponent(result.id)}`, { signal, cache: "no-store", decode: decodePrintEstimate });
  }
  return result;
}

/** 초를 "2일 16시간 17분"·"3시간 40분"·"25분" 형태로. 1분 미만은 "1분 미만". */
export function formatPrintDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return t("1분 미만");
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return [days && t("{0}일", days), hours && t("{0}시간", hours), rest && t("{0}분", rest)].filter(Boolean).join(" ");
}

/** meshyTaskId가 있으면 그 Meshy 모델을, 없으면 artworkName으로 서버가 만든 모델을 출력한다. */
export async function createPrintTask(
  artworkName = PRINT_ARTWORK_NAME,
  modelVersion?: PrintModelVersion,
  target?: PrintTarget,
) {
  if (isMockModeEnabled()) {
    return createMockPrintTask(artworkName, undefined, modelVersion);
  }

  // slot은 단색 출력에만 적용된다. 컬러에서는 보내지 않는다.
  const { slot, sizeMm, support, settings, ...rest } = target ?? {};
  const body = {
    artworkName,
    ...rest,
    ...(rest.colorMode !== "multi" && slot !== undefined ? { slot } : {}),
    ...(sizeMm !== undefined ? { sizeMm } : {}),
    ...(support ? { support: true } : {}),
    ...(settings && Object.keys(settings).length > 0 ? { settings } : {}),
  };
  const task = normalizePrintTask(await apiClient.post<unknown>("/api/prints", body));
  if (!task) {
    throw new Error(t("출력 요청 응답 형식이 올바르지 않습니다."));
  }
  rememberLastPrint(task);
  return task;
}

export async function getCurrentPrintTask(signal?: AbortSignal, authSnapshot?: AuthSnapshot) {
  return withMockFallback(
    async () => {
      const response = await apiClient.get<unknown>("/api/prints/current", { signal, authSnapshot });
      if (unwrapResponse(response) === null) {
        return null;
      }

      const task = normalizePrintTask(response);
      if (!task) {
        throw new Error(t("출력 상태 응답 형식이 올바르지 않습니다."));
      }
      if (task.status === "PRINTING") rememberLastPrint(task);
      return task;
    },
    fetchMockPrintStatus,
  );
}

export type PrintFinishStatus = "COMPLETED" | "FAILED" | "CANCELLED";

export interface PrintFinishResult {
  status: PrintFinishStatus;
  artworkName?: string;
  failureReason?: string;
  stoppedAt?: string;
}

/**
 * 끝난 출력 하나의 결과를 읽는다(GET만 보내며 출력에는 영향이 없다).
 * 아직 끝나지 않았거나 알 수 없는 응답이면 null이고, 404·통신 오류는 호출한 쪽에서 처리한다.
 */
export async function getPrintFinishResult(
  printTaskId: number,
  signal?: AbortSignal,
  authSnapshot?: AuthSnapshot,
): Promise<PrintFinishResult | null> {
  const response = await apiClient.get<unknown>(`/api/prints/${printTaskId}`, {
    signal,
    authSnapshot,
    cache: "no-store",
  });
  const candidate = unwrapResponse(response);
  if (!isRecord(candidate)) {
    return null;
  }

  const status = candidate.status === "CANCELED" ? "CANCELLED" : candidate.status;
  if (status !== "COMPLETED" && status !== "FAILED" && status !== "CANCELLED") {
    return null;
  }

  return {
    status,
    artworkName: optionalString(candidate.artworkName)?.trim() || undefined,
    failureReason: optionalString(candidate.failureReason)?.trim() || undefined,
    stoppedAt: optionalString(candidate.stoppedAt),
  };
}

export async function cancelPrintTask(printTaskId: number) {
  if (isMockModeEnabled()) {
    return cancelMockPrint(printTaskId);
  }

  await apiClient.delete<unknown>(`/api/prints/${printTaskId}`);
  return null;
}

/** 끝난 내 출력물을 프린터 판에서 치웠다고 알린다. 이 확인이 있어야 서버가 다음 출력을 시작한다. */
export async function confirmPrintBedCleared(printTaskId: number) {
  await apiClient.post<unknown>(`/api/prints/${printTaskId}/bed-cleared`);
}

/** 같은 모델·옵션으로 새 출력을 시작한다. 옵션은 서버가 저장한 값을 재사용하므로 바디를 보내지 않는다. */
export async function retryPrintTask(printTask: Pick<PrintTask, "id">, authSnapshot?: AuthSnapshot) {
  if (isMockModeEnabled()) {
    return retryMockPrint(printTask.id);
  }

  const task = normalizePrintTask(
    await apiClient.post<unknown>(`/api/prints/${printTask.id}/retry`, undefined, { authSnapshot }),
  );
  if (!task) {
    throw new Error(t("재출력 요청 응답 형식이 올바르지 않습니다."));
  }
  rememberLastPrint(task);
  return task;
}
