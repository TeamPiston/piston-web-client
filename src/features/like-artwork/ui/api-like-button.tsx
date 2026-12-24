"use client";

import { t } from "@/shared/i18n";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { ArtworkLike } from "@/entities/artwork";
import { setArtworkLike } from "../api/set-artwork-like";

interface ApiLikeButtonProps {
  artworkId: string;
  like: ArtworkLike;
  /** 서버가 확정한 값. 화면이 보관해야 카드가 다시 그려져도 유지된다. */
  onChange: (like: ArtworkLike) => void;
}

const ERROR_VISIBLE_MS = 5000;

/** API 모드의 좋아요 버튼과 개수. 누르면 바로 반영하고 실패하면 이전 값으로 되돌린다. */
export function ApiLikeButton({ artworkId, like, onChange }: ApiLikeButtonProps) {
  // 요청 중에만 있는 예상값. 비우면 서버가 확정한 like로 돌아간다.
  const [optimistic, setOptimistic] = useState<ArtworkLike | null>(null);
  const [hasError, setHasError] = useState(false);
  const isSending = useRef(false);
  const { liked, likeCount } = optimistic ?? like;

  useEffect(() => {
    if (!hasError) return;
    const timer = setTimeout(() => setHasError(false), ERROR_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [hasError]);

  const toggle = async () => {
    if (isSending.current) return;
    isSending.current = true;
    const nextLiked = !like.liked;
    setHasError(false);
    setOptimistic({ liked: nextLiked, likeCount: Math.max(0, like.likeCount + (nextLiked ? 1 : -1)) });
    try {
      onChange(await setArtworkLike(artworkId, nextLiked));
    } catch {
      setHasError(true);
    } finally {
      isSending.current = false;
      setOptimistic(null);
    }
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={t("좋아요 {0}개", likeCount)}
        aria-pressed={liked}
        aria-busy={optimistic !== null}
        className="flex h-7 items-center gap-1 text-xs font-medium text-gray-600 transition-opacity hover:opacity-75 aria-busy:cursor-wait"
      >
        <Image src={liked ? "/on.svg" : "/like.svg"} alt="" width={30} height={30} aria-hidden="true" className="h-7 w-7" />
        <span className="tabular-nums">{likeCount.toLocaleString("ko-KR")}</span>
      </button>
      {hasError && (
        <p
          role="alert"
          className="pointer-events-none absolute bottom-full right-0 z-20 mb-3 w-max max-w-[200px] rounded-lg bg-gray-900 px-3 py-2 text-xs text-white"
        >{t("좋아요를 반영하지 못했어요. 다시 눌러 주세요.")}</p>
      )}
    </div>
  );
}
