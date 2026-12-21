import { apiClient } from "@/shared/api";

/** 서버 기본 프린터의 웹캠 사진 한 장(JPEG). */
export function getWebcamSnapshot(signal?: AbortSignal) {
  return apiClient.get("/printer/webcam/snapshot", {
    signal,
    cache: "no-store",
    responseBody: "blob",
    decode: (data) => {
      if (!(data instanceof Blob) || data.size === 0) throw new Error("Invalid webcam image");
      return data;
    },
  });
}
