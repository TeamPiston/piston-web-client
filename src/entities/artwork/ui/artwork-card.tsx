"use client";

import { t } from "@/shared/i18n";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { StlViewer } from "@/shared/ui/stl-preview";
import type { Artwork } from "../model/artwork";

interface ArtworkCardProps {
  artwork: Artwork;
  likeSlot?: ReactNode;
}

export function ArtworkCard({ artwork, likeSlot }: ArtworkCardProps) {
  const detailHref = "/artwork/" + artwork.id;
  const viewerRef = useRef<HTMLDivElement>(null);
  const previewBoundsRef = useRef<HTMLAnchorElement>(null);
  const [shouldRenderViewer, setShouldRenderViewer] = useState(false);
  const [isViewerVisible, setIsViewerVisible] = useState(false);
  // 실패한 주소를 기억해, 작품이 바뀌면 새 이미지를 다시 시도한다.
  const [failedThumbnailUrl, setFailedThumbnailUrl] = useState<string | null>(null);
  const thumbnailUrl = artwork.thumbnailUrl !== failedThumbnailUrl ? artwork.thumbnailUrl : undefined;
  const hasThumbnail = Boolean(thumbnailUrl);

  useEffect(() => {
    const viewerElement = viewerRef.current;
    const previewBounds = previewBoundsRef.current;

    // 이미지를 보여주는 동안에는 3D 미리보기를 준비하지 않는다.
    if (hasThumbnail || !viewerElement || !previewBounds) {
      return;
    }

    let active = true;
    if (typeof window.IntersectionObserver !== "function") {
      const frameId = globalThis.requestAnimationFrame(() => {
        if (!active) return;
        setIsViewerVisible(true);
        setShouldRenderViewer(true);
      });
      return () => {
        active = false;
        globalThis.cancelAnimationFrame(frameId);
      };
    }

    const proximityObserver = new window.IntersectionObserver(
      (entries) => {
        if (active && entries.some((entry) => entry.isIntersecting)) {
          setShouldRenderViewer(true);
          proximityObserver.disconnect();
        }
      },
      { rootMargin: "200px" },
    );

    // The viewport root also clips to the desktop main scroller. Exclude the
    // sticky header that covers the top of the mobile document viewport.
    const headerHeight = getComputedStyle(viewerElement).getPropertyValue("--header-height").trim() || "0px";
    let lastVisibility: boolean | undefined;
    const visibilityObserver = new window.IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!active || !entry) return;

        const { width, height } = entry.intersectionRect;
        const isVisible = entry.isIntersecting && width > 0 && height > 0;
        if (isVisible !== lastVisibility) {
          lastVisibility = isVisible;
          setIsViewerVisible(isVisible);
        }
      },
      // Edge contact can already be intersecting at ratio zero.
      { rootMargin: `-${headerHeight} 0px 0px`, threshold: Number.EPSILON },
    );

    proximityObserver.observe(viewerElement);
    visibilityObserver.observe(previewBounds);
    return () => {
      active = false;
      proximityObserver.disconnect();
      visibilityObserver.disconnect();
    };
  }, [hasThumbnail]);

  return (
    <div className="flex h-[280px] w-full max-w-[320px] flex-col justify-between rounded-[26px] bg-white/80 p-4 shadow-sm ring-1 ring-black/[0.03] backdrop-blur-sm transition hover:shadow-md xl:h-[264px]">
      <div
        ref={viewerRef}
        className="relative isolate flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[18px] border border-gray-100/50 bg-gray-50/50"
      >
        <Link
          ref={previewBoundsRef}
          href={detailHref}
          aria-label={artwork.title + t(" 작품 상세 보기")}
          className="absolute inset-0 z-10 focus-visible:-outline-offset-2"
        />
        {thumbnailUrl ? (
          <Image
            src={thumbnailUrl}
            alt=""
            fill
            unoptimized
            loading="lazy"
            onError={() => setFailedThumbnailUrl(thumbnailUrl)}
            className="object-contain"
          />
        ) : shouldRenderViewer ? (
          <StlViewer
            url={artwork.stlUrl}
            compact
            autoRotate
            interactive={false}
            paused={!isViewerVisible}
          />
        ) : (
          <div className="h-full w-full rounded-[18px] bg-[#f6f6f6]" />
        )}
      </div>

      <div className="mt-3 flex items-end justify-between gap-2 px-1 pb-0.5">
        <Link href={detailHref} className="min-w-0">
          <p className="truncate text-xs font-bold leading-tight text-gray-900">
            {artwork.title}
          </p>
          <p className="mt-1 text-[10px] text-gray-400">{artwork.author}</p>
        </Link>

        {likeSlot}
      </div>
    </div>
  );
}
