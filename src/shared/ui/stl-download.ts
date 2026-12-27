"use client";

import { useSyncExternalStore } from "react";

/** 받는 중인 모델 파일. 화면에 보이는 값이 바뀔 때만 새 객체가 된다. */
export interface ModelDownload {
  loadedMb: string;
  /** 서버가 전체 크기를 알려 주지 않으면 null이다. */
  totalMb: string | null;
  percent: number | null;
}

type ProgressLike = Pick<ProgressEvent, "loaded" | "total" | "lengthComputable">;

const BYTES_PER_MB = 1_000_000;
// 같은 주소를 여러 화면이 함께 기다리므로 주소별로 하나만 둔다. 다 받거나 실패하면 지운다.
const downloads = new Map<string, ModelDownload>();
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((listener) => listener());
const toMb = (bytes: number) => (bytes / BYTES_PER_MB).toFixed(1);

function reportDownload(url: string, { loaded, total, lengthComputable }: ProgressLike) {
  // 압축해 보낸 응답은 Content-Length가 실제로 받은 양보다 작아 퍼센트를 계산할 수 없다.
  const hasTotal = lengthComputable && total > 0 && loaded <= total;
  const next: ModelDownload = {
    loadedMb: toMb(loaded),
    totalMb: hasTotal ? toMb(total) : null,
    percent: hasTotal ? Math.floor((loaded / total) * 100) : null,
  };
  const previous = downloads.get(url);
  if (previous?.loadedMb === next.loadedMb && previous.totalMb === next.totalMb && previous.percent === next.percent) return;
  downloads.set(url, next);
  notify();
}

function endDownload(url: string) {
  if (downloads.delete(url)) notify();
}

/** 로더의 load 콜백에 진행 기록을 더한다. 요청은 로더가 원래 보내던 하나뿐이다. */
export function withDownloadProgress<Data>(
  url: string,
  onLoad: (data: Data) => void,
  onProgress?: (event: ProgressEvent) => void,
  onError?: (error: unknown) => void,
) {
  return [
    (data: Data) => { endDownload(url); onLoad(data); },
    (event: ProgressEvent) => { reportDownload(url, event); onProgress?.(event); },
    (error: unknown) => { endDownload(url); onError?.(error); },
  ] as const;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useModelDownload(url: string) {
  return useSyncExternalStore(subscribe, () => downloads.get(url) ?? null, () => null);
}
