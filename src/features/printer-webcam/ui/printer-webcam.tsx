"use client";

import { t } from "@/shared/i18n";
import { Maximize2 } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { getServerWebcamFrame, getWebcamFrame, subscribeWebcam, watchWebcam } from "../model/webcam-feed";

function getLastFrameText(receivedAt: number, now: number) {
  const minutes = Math.max(0, Math.round((now - receivedAt) / 60_000));
  return t("{0} 화면이에요.", minutes < 1 ? t("방금 전") : t("{0}분 전", minutes));
}

/**
 * 프린터 웹캠. 화면 밖이거나 탭이 가려지면 멈추고, 연결이 끊겨도 계속 다시 시도한다.
 * 같은 페이지에 여러 개 띄워도 같은 사진을 함께 쓴다.
 */
export function PrinterWebcam({ className = "" }: { className?: string }) {
  const { src, receivedAt, failedAt } = useSyncExternalStore(subscribeWebcam, getWebcamFrame, getServerWebcamFrame);
  const failed = failedAt !== null;
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!boxRef.current) return;
    let unwatch: (() => void) | null = null;
    const observer = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting) {
        unwatch ??= watchWebcam();
      } else {
        unwatch?.();
        unwatch = null;
      }
    });
    observer.observe(boxRef.current);
    return () => {
      observer.disconnect();
      unwatch?.();
    };
  }, []);

  return (
    <div ref={boxRef} className={`relative overflow-hidden rounded-xl bg-black ${className}`}>
      {src ? (
        // 계속 바뀌는 blob URL이라 이미지 최적화를 끈다.
        <Image src={src} alt={t("프린터 실시간 카메라")} fill unoptimized className="object-contain" />
      ) : (
        <p role="status" className="grid h-full place-items-center text-sm text-gray-300">
          {failed ? t("카메라에 연결할 수 없어요.") : t("카메라를 불러오는 중이에요.")}
        </p>
      )}
      {src && failedAt !== null && (
        <div className="absolute inset-0 grid place-content-center bg-black/60 px-4 text-center text-sm text-white">
          <p role="status" className="font-semibold">{t("카메라 사진을 받지 못하고 있어요.")}</p>
          <p className="mt-1">{getLastFrameText(receivedAt, failedAt)}</p>
        </div>
      )}
      <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">
        <span className={`h-1.5 w-1.5 rounded-full ${failed ? "bg-gray-400" : "bg-red-500"}`} aria-hidden="true" />
        {failed ? t("연결 끊김") : "LIVE"}
      </span>
      <button
        type="button"
        onClick={() => void boxRef.current?.requestFullscreen().catch(() => undefined)}
        aria-label={t("카메라 전체 화면")}
        className="absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
      >
        <Maximize2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
