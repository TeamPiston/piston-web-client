"use client";

import { Maximize2 } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { getWebcamSnapshot } from "../api/webcam";

/** 사진을 이 간격으로 다시 받아 실시간처럼 보여준다(서버 제한 분당 120장). */
const REFRESH_MS = 1000;

/**
 * 프린터 웹캠. 탭이 가려지면 멈추고, 연결이 끊겨도 계속 다시 시도한다.
 * 같은 화면에 둘 이상 띄우면 서버 한도를 함께 쓰므로 refreshMs를 늘려 준다.
 */
export function PrinterWebcam({ className = "", refreshMs = REFRESH_MS }: { className?: string; refreshMs?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let shown: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function refresh() {
      if (!document.hidden) {
        try {
          const blob = await getWebcamSnapshot(controller.signal);
          const next = URL.createObjectURL(blob);
          if (shown) URL.revokeObjectURL(shown);
          shown = next;
          setSrc(next);
          setFailed(false);
        } catch {
          if (controller.signal.aborted) return;
          setFailed(true);
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, refreshMs);
    }

    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [refreshMs]);

  return (
    <div ref={boxRef} className={`relative overflow-hidden rounded-xl bg-black ${className}`}>
      {src ? (
        // 1초마다 바뀌는 blob URL이라 이미지 최적화를 끈다.
        <Image src={src} alt="프린터 실시간 카메라" fill unoptimized className="object-contain" />
      ) : (
        <p role="status" className="grid h-full place-items-center text-sm text-gray-300">
          {failed ? "카메라에 연결할 수 없어요." : "카메라를 불러오는 중이에요."}
        </p>
      )}
      <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white">
        <span className={`h-1.5 w-1.5 rounded-full ${failed ? "bg-gray-400" : "bg-red-500"}`} aria-hidden="true" />
        {failed ? "연결 끊김" : "LIVE"}
      </span>
      <button
        type="button"
        onClick={() => void boxRef.current?.requestFullscreen().catch(() => undefined)}
        aria-label="카메라 전체 화면"
        className="absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
      >
        <Maximize2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
