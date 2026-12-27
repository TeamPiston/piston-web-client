"use client";

import { t } from "@/shared/i18n";
import { Box } from "lucide-react";
import Image from "next/image";
import { useRef, useState } from "react";
import type { PrintTask } from "@/entities/print";
import { ArtworkModelPreview } from "@/features/stl-viewer";
import { isMockModeEnabled } from "@/shared/mock/mock-data";

/**
 * 출력한 모델의 미리보기. STL은 수십 MB라 썸네일을 먼저 보여주고, 3D는 누를 때만 받는다.
 * Mock의 STL은 수 KB이고 썸네일이 없어 바로 3D로 보여준다.
 */
export function PrintModelPreview({ modelUrl, modelVersion, thumbnailUrl, static: isStatic = false }: {
  modelUrl?: string;
  modelVersion?: PrintTask["modelVersion"];
  thumbnailUrl?: string;
  /** 돌려 볼 수 없는 작은 미리보기 */
  static?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [is3dRequested, setIs3dRequested] = useState(false);
  const [failedThumbnail, setFailedThumbnail] = useState<string | null>(null);
  const shows3d = Boolean(modelUrl) && (is3dRequested || isMockModeEnabled());

  return (
    <div ref={container} tabIndex={-1} className="relative h-full w-full">
      {modelUrl && shows3d ? (
        <ArtworkModelPreview
          stlUrl={modelUrl}
          color={modelVersion?.color}
          scale={modelVersion?.scale}
          variant="detail-compact"
          showFullscreenControl={false}
          static={isStatic}
        />
      ) : thumbnailUrl && thumbnailUrl !== failedThumbnail ? (
        <Image src={thumbnailUrl} alt="" fill unoptimized onError={() => setFailedThumbnail(thumbnailUrl)} className="object-contain" />
      ) : (
        <Box aria-hidden="true" className="absolute inset-0 m-auto h-10 w-10 text-gray-300" />
      )}
      {modelUrl && !shows3d && (
        <button
          type="button"
          onClick={() => {
            setIs3dRequested(true);
            // 버튼이 사라져도 키보드 위치를 잃지 않게 한다.
            container.current?.focus({ preventScroll: true });
          }}
          className="absolute bottom-3 right-3 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white hover:bg-black/80"
        >{t("3D로 보기")}</button>
      )}
    </div>
  );
}
