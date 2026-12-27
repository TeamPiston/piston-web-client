"use client";

import { t } from "@/shared/i18n";
import Image from "next/image";
import { useState } from "react";
import { useModelDownload } from "./stl-download";

/** 3D 모델이 준비될 때까지 캔버스 위에 덮는 썸네일과 받은 양. three.js를 불러오기 전에도 쓸 수 있다. */
export function StlLoading({ url, thumbnailUrl }: { url: string; thumbnailUrl?: string }) {
  const [failedThumbnailUrl, setFailedThumbnailUrl] = useState<string>();
  const download = useModelDownload(url);
  const showsThumbnail = Boolean(thumbnailUrl) && thumbnailUrl !== failedThumbnailUrl;
  const isReceiving = download !== null && download.percent !== 100;
  const text = !isReceiving ? t("3D 미리보기를 준비하고 있어요.")
    : download.totalMb === null ? t("3D 모델 받는 중 · {0}MB", download.loadedMb)
      : t("3D 모델 받는 중 · {0}MB / {1}MB ({2}%)", download.loadedMb, download.totalMb, download.percent);

  return (
    <div className="pointer-events-none absolute inset-0">
      {showsThumbnail && thumbnailUrl && (
        <Image src={thumbnailUrl} alt="" fill unoptimized onError={() => setFailedThumbnailUrl(thumbnailUrl)} loading="eager" className="object-contain" />
      )}
      {/* 오른쪽은 전체화면 버튼 자리로 비워 둔다. */}
      <div className={showsThumbnail ? "absolute left-4 right-16 top-4 flex justify-center" : "grid h-full w-full place-items-center px-4"}>
        <p
          // 숫자가 바뀔 때마다 읽지 않도록, 받는 동안에는 알림 대신 진행률로 전달한다.
          {...(isReceiving
            ? { role: "progressbar", "aria-label": t("3D 모델 받는 중"), "aria-valuemin": 0, "aria-valuemax": 100,
              "aria-valuenow": download.percent ?? undefined, "aria-valuetext": text }
            : { role: "status" })}
          className={showsThumbnail
            ? "rounded-full bg-white px-4 py-2 text-center text-xs text-gray-500 shadow-md ring-1 ring-black/[0.04]"
            : "text-center text-sm text-gray-600"}
        >{text}</p>
      </div>
    </div>
  );
}
