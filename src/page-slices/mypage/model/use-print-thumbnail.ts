"use client";

import { useEffect, useState } from "react";
import { getArtwork } from "@/entities/artwork";
import type { PrintSource } from "@/entities/print";
import { listMeshyModels } from "@/features/generate-3d-model";

/**
 * 출력 작업 응답에는 썸네일이 없어, 출력한 원본 모델(내 Meshy 모델이나 Feed 작품)의 썸네일을 찾는다.
 * 찾지 못하면 undefined다. 썸네일은 부가 정보라 조회 실패를 알리지 않는다.
 */
export function usePrintThumbnail(source: PrintSource | undefined) {
  const artworkId = source && "artworkId" in source ? source.artworkId : undefined;
  const meshyTaskId = source && "meshyTaskId" in source ? source.meshyTaskId : undefined;
  const id = artworkId ?? meshyTaskId;
  const [found, setFound] = useState<{ id: string; url?: string } | null>(null);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    const request = artworkId
      ? getArtwork(artworkId, signal).then(({ thumbnailUrl }) => thumbnailUrl)
      : listMeshyModels({ signal }).then((models) => models.find(({ taskId }) => taskId === id)?.thumbnailUrl);
    request.then((url) => {
      if (!signal.aborted) setFound({ id, url });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [artworkId, id]);

  return found?.id === id ? found?.url : undefined;
}
