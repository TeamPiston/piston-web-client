"use client";

import { t } from "@/shared/i18n";
import { ArrowLeft, Download } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getArtwork, type ArtworkLike, type PublishedArtwork } from "@/entities/artwork";
import { ApiLikeButton } from "@/features/like-artwork";
import { PrintModelButton } from "@/features/print-artwork";
import { ArtworkModelPreview, type ModelPaint } from "@/features/stl-viewer";
import { ApiError } from "@/shared/api";
import { Header } from "@/widgets/header";

type LoadState =
  | { status: "loading" }
  | { status: "error"; notFound: boolean }
  | { status: "ready"; artwork: PublishedArtwork };

/** 서버(GET /api/artworks/:id)의 Feed 공개 작품 상세. 작성자의 모델로 바로 출력할 수 있다. */
export function ApiArtworkDetailPage({ id }: { id: string }) {
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getArtwork(id, controller.signal)
      .then((artwork) => setState({ status: "ready", artwork }))
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: "error",
          notFound: cause instanceof ApiError && cause.status === 404,
        });
      });
    return () => controller.abort();
  }, [id, reloadCount]);

  const updateLike = (artworkId: string, like: ArtworkLike) =>
    setState((current) =>
      current.status === "ready" && current.artwork.id === artworkId
        ? { status: "ready", artwork: { ...current.artwork, like } }
        : current,
    );

  const handleBack = () => {
    if (window.history.length > 1) router.back();
    else router.push("/feed");
  };

  return (
    <>
      <Header />
      <main className="box-border min-h-[calc(100dvh-var(--header-height))] w-full overflow-x-hidden bg-[#fbfbfb] px-4 py-3 sm:px-8 sm:py-4 lg:px-12">
        <div className="mx-auto max-w-[1320px]">
          <button
            type="button"
            onClick={handleBack}
            aria-label={t("이전 페이지로 돌아가기")}
            title={t("이전 페이지로 돌아가기")}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-gray-950 shadow-sm ring-1 ring-black/[0.04] transition hover:-translate-x-0.5 hover:shadow-md sm:h-12 sm:w-12"
          >
            <ArrowLeft
              className="h-5 w-5"
              strokeWidth={2.4}
              aria-hidden="true"
            />
          </button>

          {state.status === "loading" && (
            <p
              role="status"
              className="py-16 text-center text-sm text-gray-600"
            >{t("작품을 불러오는 중이에요.")}</p>
          )}

          {state.status === "error" && (
            <div
              role="alert"
              className="flex flex-col items-center gap-4 py-16 text-center text-sm text-gray-600"
            >
              <p>
                {state.notFound
                  ? t("공개된 작품을 찾을 수 없어요.")
                  : t("작품을 불러오지 못했어요.")}
              </p>
              {state.notFound ? (
                <Link
                  href="/feed"
                  className="font-semibold text-[#5a7bff] hover:underline"
                >{t("Feed로 돌아가기")}</Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setState({ status: "loading" });
                    setReloadCount((count) => count + 1);
                  }}
                  className="rounded-lg bg-[#5b7fff] px-5 py-2 font-semibold text-white hover:bg-[#4a6ee5]"
                >{t("다시 시도")}</button>
              )}
            </div>
          )}

          {state.status === "ready" && (
            <ArtworkDetail artwork={state.artwork} onLikeChange={updateLike} />
          )}
        </div>
      </main>
    </>
  );
}

function ArtworkDetail({ artwork, onLikeChange }: {
  artwork: PublishedArtwork;
  onLikeChange: (artworkId: string, like: ArtworkLike) => void;
}) {
  const model = {
    id: artwork.id,
    name: artwork.title,
    status: "SUCCEEDED" as const,
    colored: artwork.colored,
  };
  // 출력 창의 미리보기 칸을 넘어 색·크기 입력을 가리지 않도록, 칸을 채우는 형태로 그린다.
  const renderDialogPreview = (paint?: ModelPaint) => (
    <ArtworkModelPreview
      stlUrl={artwork.stlUrl}
      glbUrl={artwork.glbUrl}
      thumbnailUrl={artwork.thumbnailUrl}
      paint={paint}
      variant="create"
    />
  );
  return (
    <section className="mt-3 grid w-full gap-6 rounded-[28px] bg-white p-3 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:mt-4 sm:p-4 lg:mx-auto lg:max-w-[1200px] lg:grid-cols-2 lg:gap-8 lg:p-[28px]">
      <div className="flex min-w-0 flex-col">
        <ArtworkModelPreview stlUrl={artwork.stlUrl} glbUrl={artwork.glbUrl} thumbnailUrl={artwork.thumbnailUrl} />
        <div className="mt-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-gray-950 sm:text-xl">
              {artwork.title}
            </h1>
            <p className="mt-2 text-sm text-gray-400">
              {artwork.author}{t("(제작자)")}{artwork.mine && t(" · 내가 공개한 작품")}
            </p>
          </div>
          {artwork.like && (
            <ApiLikeButton
              key={artwork.id}
              artworkId={artwork.id}
              like={artwork.like}
              onChange={(like) => onLikeChange(artwork.id, like)}
            />
          )}
        </div>
        <div className="mt-6">
          <PrintModelButton
            source="artwork"
            sessionId=""
            model={model}
            getCurrent={() => ({ sessionId: "", model })}
            preview={renderDialogPreview()}
            renderColorPreview={renderDialogPreview}
          />
        </div>
      </div>

      <div className="flex min-w-0 flex-col justify-between gap-6 py-1">
        {artwork.description && (
          <p className="max-h-[190px] overflow-y-auto text-[13px] leading-[1.75] text-gray-950">
            {artwork.description}
          </p>
        )}
        <div className="flex items-end justify-between gap-4">
          <p className="text-xs text-gray-500">
            {artwork.colored
              ? t("컬러 출력을 지원하는 모델이에요.")
              : t("단색으로 출력하는 모델이에요.")}
          </p>
          <a
            href={artwork.stlUrl}
            download
            aria-label={t("3D 모델 다운로드")}
            title={t("3D 모델 다운로드")}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-[#f0f0f0] text-gray-950 transition hover:bg-[#e5e5e5]"
          >
            <Download aria-hidden="true" className="h-5 w-5" />
          </a>
        </div>
      </div>
    </section>
  );
}
