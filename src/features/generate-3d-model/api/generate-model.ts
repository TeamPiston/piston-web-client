import { t } from "@/shared/i18n";
import { ApiError, apiClient, getServerMessage } from "@/shared/api";
import type { AuthSnapshot } from "@/shared/api/auth";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_PROMPT_LENGTH = 600;
export const MAX_IMAGE_PROMPT_LENGTH = 800;

/** 서버가 세는 글자 수. 이모지처럼 두 칸을 쓰는 문자도 한 글자다. */
export function getTextPromptLength(prompt: string) {
  return Array.from(prompt).length;
}

/** 서버가 세는 글자 수. multipart로 보내면 줄바꿈이 두 글자(CRLF)가 된다. */
export function getImagePromptLength(prompt: string) {
  return getTextPromptLength(prompt.trim().replace(/\r\n|\r|\n/g, "\r\n"));
}

export interface TextTo3DInput {
  prompt: string;
}

export interface ImageTo3DInput {
  image: File;
  /** 색·질감 요청. 모양은 사진을 따른다. */
  prompt?: string;
}

export interface MeshyTaskAccepted {
  taskId: string;
}

export type MeshyTaskStatus = MeshyTaskAccepted & (
  | { status: "PENDING" }
  | { status: "SUCCEEDED"; modelUrl: string }
  | { status: "FAILED"; failureReason?: string }
);

/** 서버가 유료 작업을 만들기 전에 입력값 오류(400)나 요청 제한(429)으로 거절한 요청. */
export class ModelGenerationRejectedError extends ApiError {
  constructor(cause: ApiError, message: string) {
    super(message, cause.status, cause.data, cause.kind);
    this.name = "ModelGenerationRejectedError";
  }
}

function describeRateLimit(error: ApiError, message: unknown) {
  if (message === "ThrottlerException: Too Many Requests") {
    return t("1분 동안 보낼 수 있는 3D 생성 요청 수를 넘었어요. 1분 뒤에 다시 시도해 주세요.");
  }
  const serverMessage = getServerMessage(error);
  // 이 문구에는 언제 풀리는지가 없다. 서버는 자정이 아니라 첫 생성부터 24시간을 센다.
  if (serverMessage && typeof message === "string" && /^3D 생성은 하루 \d+회까지 가능합니다\.$/.test(message)) {
    return serverMessage + t(" 첫 생성부터 24시간이 지나면 다시 만들 수 있어요.");
  }
  return serverMessage ?? t("3D 생성 요청이 많아요. 잠시 후 다시 시도해 주세요.");
}

/**
 * 거절이 확정된 요청이면 안내 문구를, 아니면 null을 돌려준다.
 * 프록시 등이 만든 400·429는 접수 여부를 알려 주지 않으므로 서버의 오류 형식일 때만 거절로 본다.
 */
function readRejection(error: ApiError) {
  const { kind, status, data } = error;
  if (kind !== "http" || !isRecord(data) || data.statusCode !== status) return null;
  const { message } = data;
  if (!isNonBlankString(message) &&
    !(Array.isArray(message) && message.length > 0 && message.every(isNonBlankString))) return null;
  if (status === 400) return getServerMessage(error) ?? t("입력 내용을 확인한 뒤 다시 보내 주세요.");
  return status === 429 ? describeRateLimit(error, message) : null;
}

export class ModelGenerationInputError extends Error {
  constructor(
    public readonly field: "prompt" | "image" | "taskId",
    message: string,
  ) {
    super(message);
    this.name = "ModelGenerationInputError";
  }
}

export class MeshyTaskConflictError extends ApiError {
  constructor(error: ApiError, public readonly taskId: string | null) {
    super(error.message, error.status, error.data, error.kind);
    this.name = "MeshyTaskConflictError";
  }
}

interface GenerationOptions {
  authSnapshot?: AuthSnapshot;
  signal?: AbortSignal;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isTaskId(value: unknown): value is string {
  // Dot segments change the route, and lone surrogate code units cannot be URL-encoded.
  return isNonBlankString(value) && value !== "." && value !== ".." && !/[\uD800-\uDFFF]/u.test(value);
}

function isModelUrl(value: string): boolean {
  // Allow HTTP(S) storage URLs and same-origin root-relative paths.
  if (/[\s\\]/.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

function decodeAcceptedTask(value: unknown, status: number): MeshyTaskAccepted {
  if (status !== 202 || !isRecord(value) || !isTaskId(value.taskId)) {
    throw new Error("Invalid Meshy task acceptance");
  }
  return { taskId: value.taskId };
}

function decodeTaskStatus(value: unknown, expectedTaskId: string): MeshyTaskStatus {
  if (!isRecord(value) || value.taskId !== expectedTaskId) {
    throw new Error("Invalid Meshy task ID in response");
  }
  const { status, modelUrl, failureReason } = value;
  if (
    (modelUrl !== undefined && !isNonBlankString(modelUrl)) ||
    (failureReason !== undefined && !isNonBlankString(failureReason))
  ) {
    throw new Error("Invalid Meshy task result");
  }

  switch (status) {
    case "PENDING":
      return { taskId: expectedTaskId, status };
    case "SUCCEEDED":
      if (modelUrl === undefined || !isModelUrl(modelUrl)) {
        throw new Error("Invalid Meshy model URL");
      }
      return { taskId: expectedTaskId, status, modelUrl };
    case "FAILED":
      return failureReason === undefined
        ? { taskId: expectedTaskId, status }
        : { taskId: expectedTaskId, status, failureReason };
    default:
      throw new Error("Unknown Meshy task status");
  }
}

async function requestModel(
  path: "/meshy/text-to-3d" | "/meshy/image-to-3d",
  body: TextTo3DInput | FormData,
  { signal, authSnapshot }: GenerationOptions,
): Promise<MeshyTaskAccepted> {
  try {
    // Fetch must not replay a potentially billable POST on a 307 or 308 redirect.
    return await apiClient.post(path, body, { signal, authSnapshot, redirect: "error", decode: decodeAcceptedTask });
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ApiError && error.status === 409 && isRecord(error.data)) {
      const { taskId } = error.data;
      if (taskId === null || isTaskId(taskId)) {
        throw new MeshyTaskConflictError(error, taskId);
      }
    }
    const rejection = error instanceof ApiError ? readRejection(error) : null;
    if (error instanceof ApiError && rejection) throw new ModelGenerationRejectedError(error, rejection);
    throw error;
  }
}

/** Aborting the local request does not guarantee cancellation of server work. */
export async function generateTextTo3D(
  { prompt }: TextTo3DInput,
  options: GenerationOptions = {},
): Promise<MeshyTaskAccepted> {
  options.signal?.throwIfAborted();
  if (typeof prompt !== "string" || prompt.trim() === "") {
    throw new ModelGenerationInputError("prompt", t("3D 모델 생성 프롬프트를 입력해 주세요."));
  }
  if (getTextPromptLength(prompt) > MAX_TEXT_PROMPT_LENGTH) {
    throw new ModelGenerationInputError("prompt", t("3D 모델을 만드는 글은 {0}자까지 보낼 수 있습니다.", MAX_TEXT_PROMPT_LENGTH));
  }

  return requestModel("/meshy/text-to-3d", { prompt }, options);
}

/** Aborting the local request does not guarantee cancellation of server work. */
export async function generateImageTo3D(
  { image, prompt = "" }: ImageTo3DInput,
  options: GenerationOptions = {},
): Promise<MeshyTaskAccepted> {
  options.signal?.throwIfAborted();
  if (typeof File === "undefined" || !(image instanceof File) || !IMAGE_TYPES.has(image.type)) {
    throw new ModelGenerationInputError("image", t("JPEG, PNG 또는 WebP 이미지 파일만 보낼 수 있습니다."));
  }
  if (image.size > MAX_IMAGE_BYTES) {
    throw new ModelGenerationInputError("image", t("이미지는 최대 10 MiB까지 보낼 수 있습니다."));
  }

  if (getImagePromptLength(prompt) > MAX_IMAGE_PROMPT_LENGTH) {
    throw new ModelGenerationInputError("prompt", t("사진과 함께 쓰는 글은 {0}자까지 보낼 수 있습니다.", MAX_IMAGE_PROMPT_LENGTH));
  }

  const body = new FormData();
  body.set("image", image);
  if (prompt.trim()) body.set("prompt", prompt.trim());
  return requestModel("/meshy/image-to-3d", body, options);
}

/** Reads the task once. The caller controls when to check again. */
export async function getMeshyTaskStatus(
  taskId: string,
  { signal, authSnapshot }: GenerationOptions = {},
): Promise<MeshyTaskStatus> {
  signal?.throwIfAborted();
  if (!isTaskId(taskId)) {
    throw new ModelGenerationInputError("taskId", t("유효한 3D 생성 작업 ID가 필요합니다."));
  }

  try {
    return await apiClient.get("/meshy/tasks/" + encodeURIComponent(taskId), {
      signal,
      authSnapshot,
      cache: "no-store",
      decode: (value) => decodeTaskStatus(value, taskId),
    });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
}

export interface MeshyModel {
  taskId: string;
  modelUrl: string;
  thumbnailUrl?: string;
  glbUrl?: string;
}

/** 본인이 만든 Meshy 모델 목록(오래된 순). 새로고침 뒤 생성 페이지 버전을 되살린다. */
export async function listMeshyModels({ signal, authSnapshot }: GenerationOptions = {}): Promise<MeshyModel[]> {
  return apiClient.get("/meshy/tasks", {
    signal,
    authSnapshot,
    cache: "no-store",
    decode: (value) => {
      if (!Array.isArray(value)) throw new Error("Invalid Meshy model list");
      return value.flatMap((item): MeshyModel[] => {
        if (!isRecord(item) || !isTaskId(item.taskId) || !isNonBlankString(item.modelUrl) || !isModelUrl(item.modelUrl)) {
          return [];
        }
        const { thumbnailUrl, glbUrl } = item;
        return [{
          taskId: item.taskId,
          modelUrl: item.modelUrl,
          ...(isNonBlankString(thumbnailUrl) && isModelUrl(thumbnailUrl) ? { thumbnailUrl } : {}),
          ...(isNonBlankString(glbUrl) && isModelUrl(glbUrl) ? { glbUrl } : {}),
        }];
      });
    },
  });
}
