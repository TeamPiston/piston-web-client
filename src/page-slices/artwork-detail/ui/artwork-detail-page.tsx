"use client";

import { ArrowLeft, Download } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore, useState } from "react";
import type { ArtworkDetail, FilamentColor } from "@/entities/artwork";
import { usePrinterQuery } from "@/entities/printer";
import { usePrinterActions } from "@/features/printer-management";
import { LikeButton } from "@/features/like-artwork";
import { PrintSettingsModal } from "@/features/print-artwork";
import { ArtworkModelPreview } from "@/features/stl-viewer";
import { Header } from "@/widgets/header";
import { fetchMockFeedPosts, getMockPublishedDesignArtwork, isMockModeEnabled, subscribeMockDesigns } from "@/shared/mock/mock-data";

interface ArtworkDetailPageProps {
  artwork: ArtworkDetail;
}

const FALLBACK_STL_URL = "/pencil-holder.stl";
const FALLBACK_FILAMENT_COLORS: FilamentColor[] = [
  { name: "빨강", value: "#f04444" },
  { name: "주황", value: "#ff7855" },
  { name: "노랑", value: "#ffd166" },
  { name: "초록", value: "#0dcc9a" },
  { name: "파랑", value: "#5a7bff" },
];

const getServerDesignVisibility = () => false;

export function MockOwnedArtworkPage({ designId }: { designId: string }) {
  const isPublished = useSyncExternalStore(
    subscribeMockDesigns,
    () => Boolean(getMockPublishedDesignArtwork(designId)),
    getServerDesignVisibility,
  );
  const artwork = isPublished ? getMockPublishedDesignArtwork(designId) : undefined;
  if (artwork) return <ArtworkDetailPage artwork={artwork} />;

  return (
    <>
      <Header />
      <main className="mx-auto flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-xl font-bold text-gray-950">공개된 디자인을 찾을 수 없어요.</h1>
        <Link href="/feed" className="text-sm font-semibold text-[#5a7bff] hover:underline">Feed로 돌아가기</Link>
      </main>
    </>
  );
}

export default function ArtworkDetailPage({ artwork }: ArtworkDetailPageProps) {
  const router = useRouter();
  const { connectedPrinter, hasActivePrint, isPrinterConnected, printJob, printStatus } = usePrinterQuery();
  const { startPrint } = usePrinterActions();
  const [printFailed, setPrintFailed] = useState(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [savedLike, setSavedLike] = useState<{ artworkId: string; liked: boolean }>();

  useEffect(() => {
    let active = true;
    void fetchMockFeedPosts().then((posts) => {
      const liked = posts.find((post) => post.id === artwork.id)?.likedByCurrentUser ?? false;
      if (active) setSavedLike({ artworkId: artwork.id, liked });
    });
    return () => { active = false; };
  }, [artwork.id]);

  const stlUrl = artwork.stlUrl ?? FALLBACK_STL_URL;
  const description =
    artwork.description ??
    artwork.title + "에 대한 상세 설명을 확인할 수 있는 작품입니다.";
  const filamentColors =
    Array.isArray(artwork.filamentColors) && artwork.filamentColors.length > 0
      ? artwork.filamentColors
      : FALLBACK_FILAMENT_COLORS;
  const filamentUsage = artwork.filamentUsage ?? {
    length: "12m",
    weight: "36g",
  };
  const estimatedPrintTime = artwork.estimatedPrintTime ?? "1시간";
  const isQueued = printStatus === "PRINTING" && printJob?.title === artwork.title && printJob.stlUrl === stlUrl;
  const canSimulatePrint = isMockModeEnabled();
  const anotherPrintIsActive = hasActivePrint && !isQueued;

  const handlePrintConfirm = ({ colorMode }: { colorMode: string }) => {
    setIsPrintModalOpen(false);

    const didStartPrint = canSimulatePrint && connectedPrinter ? startPrint({
      colorMode,
      printerId: connectedPrinter.id,
      stlUrl,
      title: artwork.title,
    }) : false;
    setPrintFailed(!didStartPrint);
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      router.back();
      return;
    }

    router.push("/feed");
  };

  return (
    <>
      <Header />
      <main className="box-border min-h-[calc(100vh-100px)] w-full overflow-x-hidden bg-[#fbfbfb] px-4 py-3 sm:px-8 sm:py-4 lg:h-[calc(100vh-100px)] lg:overflow-y-auto lg:px-12 lg:pb-6 lg:pt-[52px] 2xl:px-16">
        <div className="mx-auto h-12 max-w-[1600px]">
          {(isQueued || anotherPrintIsActive || printFailed) && (
            <div
              role="status"
              aria-live="polite"
              className={[
                "text-center text-base font-semibold leading-6",
                isQueued || anotherPrintIsActive ? "text-[#5a7bff]" : "text-red-500",
              ].join(" ")}
            >
              {isQueued ? (
                <>
                  <p>출력이 시작되었습니다.</p>
                  <p>마이페이지에서 출력 상황을 확인해 주세요!</p>
                </>
              ) : anotherPrintIsActive ? (
                <p>이미 다른 출력 작업이 진행 중이에요. 마이페이지에서 확인해 주세요.</p>
              ) : (
                <>
                  <p>출력을 실패했습니다.</p>
                  <p>주의 사항을 확인해 주세요.</p>
                </>
              )}
            </div>
          )}
        </div>

        <div className="mx-auto max-w-[1320px]">
          <button
          type="button"
          onClick={handleBack}
          aria-label="이전 페이지로 돌아가기"
          title="이전 페이지로 돌아가기"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-gray-950 shadow-sm ring-1 ring-black/[0.04] transition hover:-translate-x-0.5 hover:shadow-md sm:h-12 sm:w-12"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
          </button>

          <section className="mt-3 grid w-full gap-6 rounded-[28px] bg-white p-3 shadow-[0_8px_24px_rgba(0,0,0,0.08)] sm:mt-4 sm:p-4 lg:mx-auto lg:min-h-[600px] lg:max-w-[1200px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-8 lg:p-[28px] 2xl:grid-cols-[504px_504px] 2xl:gap-24">
          <div className="flex min-w-0 flex-col">
            <ArtworkModelPreview stlUrl={stlUrl} />

            <div className="mt-4 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h1 className="max-w-[20ch] truncate text-lg font-semibold text-gray-950 sm:text-xl">
                  {artwork.title}
                </h1>
                <p className="mt-2 text-sm text-gray-400">
                  {artwork.author}(제작자)
                </p>
              </div>

              {savedLike?.artworkId === artwork.id ? (
                <LikeButton
                  key={artwork.id}
                  className="h-10 w-10 bg-white"
                  artworkId={artwork.id}
                  initialLiked={savedLike.liked}
                />
              ) : (
                <span aria-hidden="true" className="h-10 w-10 shrink-0" />
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsPrintModalOpen(true)}
              disabled={!canSimulatePrint || hasActivePrint}
              className="mt-10 h-11 w-full rounded-lg bg-[#5a7bff] text-sm font-semibold text-white transition hover:bg-[#4a6ee5] active:scale-[0.99] disabled:cursor-default disabled:hover:bg-[#5a7bff]"
            >
              {!canSimulatePrint ? "작품 출력 연동 준비 중" : hasActivePrint ? "출력 대기 중" : "출력하기"}
            </button>
          </div>

          <div className="flex min-w-0 flex-col justify-start gap-7 py-1">
            <div className="min-h-[255px]">
              <p className="h-full max-h-[190px] overflow-y-auto text-[13px] leading-[1.75] text-gray-950 font-normal">
                {description}
              </p>
            </div>

            <div className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-3">
                <p className="text-xs font-medium text-gray-950">필요한 필라멘트 색상</p>
                <div className="flex flex-wrap items-center gap-3">
                  {filamentColors.map((color) => (
                    <span
                      key={color.name}
                      aria-label={color.name}
                      title={color.name}
                      className="h-8 w-8 rounded-full ring-1 ring-black/[0.03]"
                      style={{ backgroundColor: color.value }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <p className="text-xs font-medium text-gray-950">필요한 필라멘트 사용량</p>
                <p className="text-lg font-bold tracking-normal text-gray-950">
                  {filamentUsage.length}
                  <span className="px-2 text-gray-300">|</span>
                  {filamentUsage.weight}
                </p>
              </div>

              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-medium text-gray-950">예상 출력 시간</p>
                  <p className="text-lg font-bold text-gray-950">
                    {estimatedPrintTime}
                  </p>
                </div>

                <a
                  href={stlUrl}
                  download
                  aria-label="3D 모델 다운로드"
                  title="3D 모델 다운로드"
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-[#f0f0f0] text-gray-950 transition hover:bg-[#e5e5e5]"
                >
                  <Download aria-hidden="true" className="h-5 w-5" />
                </a>
              </div>
            </div>
          </div>
          </section>
        </div>
      </main>
      <PrintSettingsModal
        isOpen={isPrintModalOpen}
        isPrinterConnected={isPrinterConnected}
        printer={connectedPrinter}
        estimatedPrintTime={estimatedPrintTime}
        filamentColors={filamentColors}
        filamentUsage={filamentUsage}
        onClose={() => setIsPrintModalOpen(false)}
        onConfirm={handlePrintConfirm}
        onOpenPrinterManagement={() => {
          setIsPrintModalOpen(false);
          router.push("/mypage?tab=printer");
        }}
      />
    </>
  );
}
