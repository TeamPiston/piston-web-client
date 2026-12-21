import { apiClient } from "@/shared/api";

/** 프린터 QIDI Box 한 칸(slot은 0부터). */
export interface BoxSlot {
  slot: number;
  inserted: boolean;
  material: string;
  color: string;
}

function isBoxSlot(value: unknown): value is BoxSlot {
  if (typeof value !== "object" || value === null) return false;
  const { slot, inserted, material, color } = value as Record<string, unknown>;
  return Number.isInteger(slot) && typeof inserted === "boolean" && typeof material === "string" &&
    typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color);
}

/** 서버 기본 프린터의 Box 칸. Box가 없으면 빈 배열. */
export function getBoxSlots(signal?: AbortSignal) {
  return apiClient.get("/printer/box", {
    signal,
    cache: "no-store",
    decode: (data) => {
      if (!Array.isArray(data)) throw new Error("Invalid box slots");
      return data.filter(isBoxSlot);
    },
  });
}
