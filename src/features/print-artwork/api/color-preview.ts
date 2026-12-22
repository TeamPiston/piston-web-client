import { apiClient } from "@/shared/api";

/** 컬러로 출력하면 칠해질 색. labels[t]는 GLB t번째 삼각형의 palette 인덱스. */
export interface ColorPreview {
  palette: { slot: number; color: string }[];
  labels: Uint8Array;
}

function decode(data: unknown): ColorPreview {
  if (typeof data !== "object" || data === null) throw new Error("Invalid color preview");
  const { palette, labels } = data as Record<string, unknown>;
  if (!Array.isArray(palette) || typeof labels !== "string") throw new Error("Invalid color preview");
  const slots = palette.filter((entry): entry is { slot: number; color: string } =>
    typeof entry === "object" && entry !== null && Number.isInteger((entry as { slot?: unknown }).slot) &&
    /^#[0-9a-f]{6}$/i.test(String((entry as { color?: unknown }).color)));
  if (slots.length !== palette.length) throw new Error("Invalid color preview");
  return { palette: slots, labels: Uint8Array.from(atob(labels), (char) => char.charCodeAt(0)) };
}

/** 서버가 실제 컬러 출력과 같은 방식으로 칠한 결과. 내 모델은 meshyTaskId, Feed 작품은 artworkId. */
export function getColorPreview(target: { meshyTaskId: string } | { artworkId: string }, signal?: AbortSignal) {
  return apiClient.get(`/api/prints/color-preview?${new URLSearchParams(target)}`, {
    signal,
    cache: "no-store",
    decode,
  });
}
