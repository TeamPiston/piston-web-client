"use client";

import { Box, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { listArtworks, type PublishedArtwork } from "@/entities/artwork";
import { listMeshyModels, type MeshyModel } from "@/features/generate-3d-model";
import { PrintModelButton } from "@/features/print-artwork";
import { PublishArtworkButton } from "@/features/publish-artwork";
import { ArtworkModelPreview, type ModelPaint } from "@/features/stl-viewer";
import { useNativeDialog } from "@/shared/ui";

export interface ApiDesign extends MeshyModel {
  title: string;
  /** Feed 공개 여부. 공개 목록을 확인하지 못했으면 null */
  published: boolean | null;
}

/** 서버는 오래된 순으로 준다. 공개하지 않은 모델은 이름이 없어 생성 화면처럼 버전 번호를 붙이고, 최신 것을 앞에 둔다. */
export function toApiDesigns(models: MeshyModel[], artworks: PublishedArtwork[] | null): ApiDesign[] {
  return models.map((model, index) => {
    const artwork = artworks?.find(({ meshyTaskId }) => meshyTaskId === model.taskId);
    return { ...model, title: artwork?.title || `버전 ${index + 1}`, published: artworks ? Boolean(artwork) : null };
  }).reverse();
}

/** 3D 캔버스는 브라우저가 한 번에 만들 수 있는 수가 적어, 썸네일이 없는 앞의 몇 개만 그린다. */
const MAX_LIVE_PREVIEWS = 6;

type LoadState = { status: "loading" | "error" } | { status: "ready"; designs: ApiDesign[] };

/** API 모드 '내가 만든 디자인': 생성한 모델 목록, Feed 공개 관리, 출력. */
export function ApiDesignSection({ onPrintClose }: { onPrintClose: () => void }) {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      listMeshyModels({ signal }),
      // 공개 여부를 못 읽어도 내 디자인은 보여준다.
      listArtworks({ mine: true, signal }).catch(() => null),
    ])
      .then(([models, artworks]) => {
        if (!signal.aborted) setState({ status: "ready", designs: toApiDesigns(models, artworks) });
      })
      .catch(() => {
        // 이미 보여주는 목록이 있으면 다시 읽기에 실패해도 남겨 둔다.
        if (!signal.aborted) setState((previous) => previous.status === "ready" ? previous : { status: "error" });
      });
    return () => controller.abort();
  }, [reloadCount]);

  const close = useCallback(() => {
    setSelectedId(null);
    setReloadCount((count) => count + 1);
    onPrintClose();
  }, [onPrintClose]);

  const designs = state.status === "ready" ? state.designs : [];
  const selected = designs.find(({ taskId }) => taskId === selectedId);
  const withoutThumbnail = designs.filter(({ thumbnailUrl }) => !thumbnailUrl).slice(0, MAX_LIVE_PREVIEWS);

  return (
    <section className="mt-14 pb-12">
      <h2 className="text-xl font-bold text-gray-950">내가 만든 디자인</h2>
      {state.status === "loading" && <p role="status" className="mt-6 text-sm text-gray-500">디자인을 불러오는 중이에요.</p>}
      {state.status === "error" && (
        <div role="alert" className="mt-6 text-sm text-gray-600">
          <p>디자인을 불러오지 못했어요.</p>
          <button
            type="button"
            onClick={() => {
              setState({ status: "loading" });
              setReloadCount((count) => count + 1);
            }}
            className="mt-3 rounded-lg border border-gray-300 bg-white px-5 py-2 font-medium hover:bg-gray-50"
          >
            다시 시도
          </button>
        </div>
      )}
      {state.status === "ready" && designs.length === 0 && (
        <p className="mt-6 rounded-2xl border border-gray-300 bg-white px-5 py-4 text-sm text-gray-500">
          아직 만든 디자인이 없어요.{" "}
          <Link href="/create" className="font-semibold text-[#5a7bff]">새 디자인 만들기</Link>
        </p>
      )}
      {designs.length > 0 && (
        <ul className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {designs.map((design) => (
            <li key={design.taskId}>
              <button
                type="button"
                onClick={() => setSelectedId(design.taskId)}
                aria-label={`${design.title} 상세 보기`}
                className="block w-full overflow-hidden rounded-2xl border border-gray-300 bg-white text-left transition-shadow hover:shadow-md"
              >
                <span className="relative block h-40 overflow-hidden bg-[#f6f6f6]">
                  <DesignThumbnail design={design} live={withoutThumbnail.includes(design)} />
                </span>
                <span className="flex items-center justify-between gap-3 border-t border-gray-100 px-5 py-4">
                  <span className="truncate text-base font-bold text-gray-950">{design.title}</span>
                  {design.published !== null && (
                    <span className={"shrink-0 rounded-full border px-3 py-1 text-xs font-medium " +
                      (design.published ? "border-blue-100 text-[#5a7bff]" : "border-gray-200 text-gray-500")}>
                      {design.published ? "Feed 공개" : "비공개"}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && <ApiDesignDialog design={selected} onClose={close} />}
    </section>
  );
}

function DesignThumbnail({ design, live }: { design: ApiDesign; live: boolean }) {
  const [failed, setFailed] = useState(false);
  if (design.thumbnailUrl && !failed) {
    return <Image src={design.thumbnailUrl} alt="" fill unoptimized loading="lazy" onError={() => setFailed(true)} className="object-contain" />;
  }
  if (live) {
    return <ArtworkModelPreview stlUrl={design.modelUrl} variant="detail-compact" showFullscreenControl={false} cameraDistance={68} static />;
  }
  return <Box aria-hidden="true" className="absolute inset-0 m-auto h-10 w-10 text-gray-300" />;
}

function ApiDesignDialog({ design, onClose }: { design: ApiDesign; onClose: () => void }) {
  const titleId = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const { dialogRef, onCancel } = useNativeDialog({ onClose, initialFocusRef: closeButton });
  const model = { id: design.taskId, name: design.title, status: "SUCCEEDED" as const, colored: Boolean(design.glbUrl) };
  const renderPreview = (paint?: ModelPaint) => (
    <ArtworkModelPreview
      stlUrl={design.modelUrl}
      glbUrl={design.glbUrl}
      paint={paint}
      cameraDistance={56}
      variant="detail-compact"
      showFullscreenControl={false}
    />
  );

  return (
    <dialog
      ref={dialogRef}
      // 안에서 연 출력·공개 창의 ESC가 이 창까지 닫지 않게 한다.
      onCancel={(event) => { if (event.target === event.currentTarget) onCancel(event); }}
      aria-labelledby={titleId}
      className="m-auto max-h-[90dvh] w-[min(92vw,32rem)] overflow-y-auto rounded-2xl bg-white p-6 backdrop:bg-black/40"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id={titleId} className="min-w-0 truncate text-lg font-bold text-gray-950">{design.title}</h2>
        <button ref={closeButton} type="button" onClick={onClose} aria-label="닫기" className="shrink-0 rounded-lg p-2 text-gray-500 hover:bg-gray-100">
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <div className="my-4 h-64 overflow-hidden rounded-xl bg-[#f6f6f6]">{renderPreview()}</div>
      <PrintModelButton
        sessionId=""
        model={model}
        getCurrent={() => ({ sessionId: "", model })}
        preview={renderPreview()}
        renderColorPreview={renderPreview}
      />
      <PublishArtworkButton meshyTaskId={design.taskId} />
    </dialog>
  );
}
