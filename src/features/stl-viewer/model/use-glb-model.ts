"use client";

import { useGLTF } from "@react-three/drei";
import { withDownloadProgress } from "@/shared/ui/stl-preview";

type GlbLoader = Parameters<NonNullable<Parameters<typeof useGLTF>[3]>>[0];

const trackedLoaders = new WeakSet<GlbLoader>();
const failedUrls = new Set<string>();

/** useGLTF는 진행 이벤트를 받을 자리가 없어, 모든 GLB가 함께 쓰는 로더의 load에 한 번만 기록을 더한다. */
function trackDownloads(loader: GlbLoader) {
  if (trackedLoaders.has(loader)) return;
  trackedLoaders.add(loader);
  const load = loader.load.bind(loader);
  loader.load = (url, onLoad, onProgress, onError) => load(url, ...withDownloadProgress(url, onLoad, onProgress, (error) => {
    failedUrls.add(url);
    onError?.(error as ErrorEvent);
  }));
}

export function useGlbModel(url: string) {
  return useGLTF(url, true, true, trackDownloads);
}

/** 실패한 결과도 캐시에 남아 다시 시도하기 전에 지워야 한다. 이미 받았거나 받는 중인 모델은 다시 받지 않게 둔다. */
export function clearFailedGlbModel(url: string) {
  if (failedUrls.delete(url)) useGLTF.clear(url);
}
