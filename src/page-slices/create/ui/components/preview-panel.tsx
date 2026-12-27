"use client";

import { t } from "@/shared/i18n";
import { Download, Minus, Move3d, Plus, RotateCw } from "lucide-react";
import { Component, lazy, memo, Suspense, useState, type ReactNode, type RefObject } from "react";
import type { ModelPaint } from "@/features/stl-viewer";
import { PistonLogo } from "@/shared/ui";
import { StlLoading } from "@/shared/ui/stl-loading";
import type { PrintSuccessPhase, ResolvedArtworkModelParams } from "../../model/types";

export function loadArtworkViewer() {
  return import("@/features/stl-viewer");
}

class ViewerChunkLoadError extends Error {
  constructor(cause: unknown) {
    super("The 3D viewer module could not be loaded", { cause });
  }
}

async function loadArtworkModelPreview() {
  try {
    const { ArtworkModelPreview } = await loadArtworkViewer();
    return { default: ArtworkModelPreview };
  } catch (error) {
    throw new ViewerChunkLoadError(error);
  }
}

class ViewerChunkBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { failure: { error: unknown } | null }
> {
  state: { failure: { error: unknown } | null } = { failure: null };

  static getDerivedStateFromError(error: unknown) {
    return { failure: { error } };
  }

  render() {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    if (!(failure.error instanceof ViewerChunkLoadError)) throw failure.error;

    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-[28px] bg-[#f5f5f5] px-4 text-center text-sm text-gray-600">
        <p role="alert">{t("3D 뷰어를 불러오지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.")}</p>
        <button
          type="button"
          onClick={this.props.onRetry}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 font-medium text-gray-950 hover:bg-gray-50"
        >{t("다시 시도")}</button>
      </div>
    );
  }
}

interface PreviewPanelProps {
  cameraDistance: number;
  isGenerated: boolean;
  isPrintBlocked: boolean;
  isPrintCheckFailed: boolean;
  isPrintStatusChecking: boolean;
  modelParams: Pick<ResolvedArtworkModelParams, "color" | "scale" | "stlUrl"> & { glbUrl?: string; thumbnailUrl?: string; paint?: ModelPaint };
  onPrint?: () => void;
  /** 기본 출력 버튼 대신 넣을 출력 동작(API 모드의 실제 출력 버튼). */
  printAction?: ReactNode;
  onRetryPrintCheck?: () => void;
  printSuccessPhase: PrintSuccessPhase;
  recoverPreviewErrors?: boolean;
  printButtonRef?: RefObject<HTMLButtonElement | null>;
  onZoom: (direction: "in" | "out") => void;
}

type GeneratedPreviewProps = Pick<PreviewPanelProps, "cameraDistance" | "modelParams" | "recoverPreviewErrors"> & {
  children: ReactNode;
};

export function GeneratedPreview({ cameraDistance, modelParams, recoverPreviewErrors, children }: GeneratedPreviewProps) {
  const [{ attempt, Viewer }, setViewer] = useState(() => ({ attempt: 0, Viewer: lazy(loadArtworkModelPreview) }));

  function retryViewer() {
    // React.lazy keeps a rejected Promise on each component instance.
    const Viewer = lazy(loadArtworkModelPreview);
    setViewer((current) => ({ attempt: current.attempt + 1, Viewer }));
  }

  return (
    <ViewerChunkBoundary key={attempt} onRetry={retryViewer}>
      <Suspense fallback={
        <div className="relative h-full w-full overflow-hidden rounded-[28px] bg-[#f5f5f5]">
          <StlLoading url={modelParams.glbUrl || modelParams.stlUrl} thumbnailUrl={modelParams.thumbnailUrl} />
        </div>
      }>
        <Viewer
          cameraDistance={cameraDistance}
          color={modelParams.color}
          scale={modelParams.scale}
          stlUrl={modelParams.stlUrl}
          glbUrl={modelParams.glbUrl}
          thumbnailUrl={modelParams.thumbnailUrl}
          paint={modelParams.paint}
          variant="create"
          fullscreenButtonPosition="top-right"
          recoverOnError={recoverPreviewErrors}
        />
      </Suspense>
      {children}
    </ViewerChunkBoundary>
  );
}

export const PreviewPanel = memo(function PreviewPanel({
  cameraDistance,
  isGenerated,
  isPrintBlocked,
  isPrintCheckFailed,
  isPrintStatusChecking,
  modelParams,
  onPrint,
  printAction,
  onRetryPrintCheck,
  printSuccessPhase,
  recoverPreviewErrors,
  printButtonRef,
  onZoom,
}: PreviewPanelProps) {
  return (
    <section className="flex min-h-[720px] min-w-0 flex-col items-center bg-white px-6 pb-8 pt-20 lg:pt-[clamp(32px,calc(100dvh-760px),120px)] xl:min-h-0 xl:overflow-y-auto">
      <div className="relative h-[600px] w-full max-w-[432px] xl:min-h-0 xl:max-h-[600px] xl:flex-1">
        {printSuccessPhase !== "hidden" && (
          <div
            role="status"
            aria-live="polite"
            className={[
              "pointer-events-none absolute -top-20 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap text-center transition-opacity duration-500",
              printSuccessPhase === "fading" ? "opacity-0" : "opacity-100",
            ].join(" ")}
          >
            <p className="font-semibold text-blue-600">{t("출력이 시작되었습니다.")}</p>
            <p className="font-semibold text-blue-600">{t("마이페이지에서 출력 상황을 확인해 주세요!")}</p>
          </div>
        )}
        {isGenerated ? (
          <GeneratedPreview
            cameraDistance={cameraDistance}
            modelParams={modelParams}
            recoverPreviewErrors={recoverPreviewErrors}
          >
            <div className="absolute left-1/2 bottom-4 flex whitespace-nowrap -translate-x-1/2 items-center gap-2 rounded-full bg-white px-4 py-2 text-xs text-gray-500 shadow-md ring-1 ring-black/[0.04]">
              <Move3d className="h-4 w-4 text-gray-950" aria-hidden="true" />{t("드래그해서 돌려보세요")}</div>
            <div className="absolute bottom-4 right-4 flex flex-col overflow-hidden rounded-2xl bg-white shadow-md ring-1 ring-black/[0.06]">
              <button
                type="button"
                onClick={() => onZoom("in")}
                aria-label={t("확대")}
                title={t("확대")}
                className="flex h-10 w-10 items-center justify-center text-gray-950 transition-colors hover:bg-gray-50"
              >
                <Plus className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onZoom("out")}
                aria-label={t("축소")}
                title={t("축소")}
                className="flex h-10 w-10 items-center justify-center border-t border-gray-100 text-gray-950 transition-colors hover:bg-gray-50"
              >
                <Minus className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </GeneratedPreview>
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-[28px] bg-[#f6f6f6]">
            <PistonLogo height={24} />
          </div>
        )}
      </div>

      <div className="mt-5 grid w-full max-w-[432px] grid-cols-[minmax(0,1fr)_48px] gap-7">
        {printAction ?? <button
          ref={printButtonRef}
          type="button"
          onClick={onPrint}
          disabled={!onPrint || !isGenerated || isPrintBlocked || isPrintCheckFailed || isPrintStatusChecking}
          className="h-12 rounded-lg bg-[#5a7bff] text-sm font-semibold text-white transition-colors hover:bg-[#4a6ee5] disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-white"
        >
          {isPrintStatusChecking ? t("프린터 상태 확인 중...") : isGenerated ? (onPrint ? t("출력하기") : t("미리보기 전용")) : t("디자인을 생성해 주세요.")}
        </button>}
        {isGenerated ? (
          <a
            href={modelParams.stlUrl}
            download
            aria-label={t("3D 모델 다운로드")}
            title={t("3D 모델 다운로드")}
            className="flex h-12 w-12 items-center justify-center rounded-lg border border-gray-200 text-[#5a7bff] transition-colors hover:bg-gray-50"
          >
            <Download className="h-5 w-5" aria-hidden="true" />
          </a>
        ) : (
          <button
            type="button"
            disabled
            aria-label={t("3D 모델 다운로드 비활성화")}
            title={t("디자인 생성 후 다운로드할 수 있어요")}
            className="flex h-12 w-12 items-center justify-center rounded-lg bg-gray-300 text-white"
          >
            <Download className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
      {isGenerated && isPrintCheckFailed && (
        <div className="mt-4 w-full max-w-[432px] text-center">
          <p role="alert" className="text-sm leading-6 text-red-600">{t("현재 프린터 상태를 확인할 수 없어 출력을 시작할 수 없습니다")}</p>
          <button
            type="button"
            onClick={onRetryPrintCheck}
            disabled={isPrintBlocked || isPrintStatusChecking}
            className="mt-3 inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-950 transition-colors hover:bg-gray-50"
          >
            <RotateCw className={`h-4 w-4${isPrintStatusChecking ? " animate-spin" : ""}`} aria-hidden="true" />{t("다시 시도")}</button>
        </div>
      )}
      <p className="mt-4 max-w-[432px] text-center text-xs leading-5 text-gray-400">
        {onPrint ? (
          <>{t("생성한 디자인은 기본으로 비공개예요.")}<br />{t("Feed에 올리려면 마이페이지에서 공개로 바꿔 주세요.")}</>
        ) : printAction ? t("출력하기를 누르면 학교 3D 프린터에서 바로 출력돼요.")
          : !isGenerated ? t("모델을 만들면 출력하거나 Feed에 공개할 수 있어요.") : t("이 화면에서는 미리보기와 다운로드만 제공해요.")}
      </p>
    </section>
  );
});
