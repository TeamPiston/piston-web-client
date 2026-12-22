"use client";

import { useEffect, useRef, useState } from "react";
import { fetchMockFeedPosts, toggleMockFeedLike } from "@/shared/mock/mock-data";

export function useLikeArtwork(initialLiked?: boolean, artworkId?: string) {
  const [liked, setLiked] = useState(initialLiked ?? false);
  const needsSavedState = initialLiked === undefined && Boolean(artworkId);
  const [isPending, setIsPending] = useState(needsSavedState);
  const isTogglingRef = useRef(false);

  // 초기값을 받지 않은 화면(작품 상세)은 저장된 찜 상태를 불러온다.
  useEffect(() => {
    if (!needsSavedState) return;
    let active = true;
    void fetchMockFeedPosts()
      .then((posts) => {
        if (active) setLiked(posts.find((post) => post.id === artworkId)?.likedByCurrentUser ?? false);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setIsPending(false);
      });
    return () => { active = false; };
  }, [artworkId, needsSavedState]);

  const toggleLike = async () => {
    if (isTogglingRef.current) {
      return;
    }

    if (!artworkId) {
      setLiked((prev) => !prev);
      return;
    }

    const previousLiked = liked;
    isTogglingRef.current = true;
    setIsPending(true);
    // TODO: 실제 API 연동 시 낙관적 업데이트 및 실패 시 롤백 로직 적용
    setLiked(!previousLiked);

    try {
      const nextLiked = await toggleMockFeedLike(artworkId);
      setLiked(nextLiked);
    } catch {
      setLiked(previousLiked);
    } finally {
      isTogglingRef.current = false;
      setIsPending(false);
    }
  };

  return { liked, isPending, toggleLike };
}
