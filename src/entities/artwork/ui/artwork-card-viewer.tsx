"use client";

import { t } from "@/shared/i18n";
import { useEffect, useState } from "react";

type StlViewer = typeof import("@/shared/ui/stl-preview").StlViewer;

/** 썸네일이 없는 카드에서만 three.js를 받는다. 실패 화면은 StlPreviewBoundary와 같다. */
export function ArtworkCardViewer({ url, paused }: { url: string; paused: boolean }) {
  const [Viewer, setViewer] = useState<StlViewer | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (failed) return;
    let active = true;
    import("@/shared/ui/stl-preview").then(
      ({ StlViewer }) => { if (active) setViewer(() => StlViewer); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [failed]);

  if (Viewer) return <Viewer url={url} compact autoRotate interactive={false} paused={paused} />;
  if (!failed) return <div className="h-full w-full rounded-[18px] bg-[#f6f6f6]" />;
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-gray-50 px-3 text-center text-gray-800">
      <p role="alert" className="text-sm">{t("3D 미리보기를 불러오지 못했어요.")}</p>
      <button
        type="button"
        onClick={() => setFailed(false)}
        className="pointer-events-auto rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-blue-600"
      >{t("다시 시도")}</button>
    </div>
  );
}
