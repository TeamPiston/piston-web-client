"use client";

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
  const [shouldRenderViewer, setShouldRenderViewer] = useState(false);

  useEffect(() => {
    const viewerElement = viewerRef.current;

    if (!viewerElement) {
      return;
    }

    if (!("IntersectionObserver" in window)) {
      const frameId = globalThis.requestAnimationFrame(() => setShouldRenderViewer(true));
      return () => globalThis.cancelAnimationFrame(frameId);
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShouldRenderViewer(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );

    observer.observe(viewerElement);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex h-[280px] w-full max-w-[320px] flex-col justify-between rounded-[26px] bg-white/80 p-4 shadow-sm ring-1 ring-black/[0.03] backdrop-blur-sm transition hover:shadow-md xl:h-[264px]">
      <div
        ref={viewerRef}
        className="relative isolate flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[18px] border border-gray-100/50 bg-gray-50/50"
      >
        <Link href={detailHref} aria-label={artwork.title + " 작품 상세 보기"} className="absolute inset-0 z-10 focus-visible:-outline-offset-2" />
        {shouldRenderViewer ? (
          <StlViewer url={artwork.stlUrl} compact autoRotate interactive={false} />
        ) : (
          <div className="h-full w-full rounded-[18px] bg-[#f6f6f6]" />
        )}
      </div>

      <div className="mt-3 flex items-end justify-between px-1 pb-0.5">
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
