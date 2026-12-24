"use client";

import { t } from "@/shared/i18n";
import { useEffect, useState } from "react";
import { ArtworkCard, ArtworkCardSkeleton, listArtworks, type Artwork, type ArtworkLike } from "@/entities/artwork";
import { EmptyResult, FeedSearchInput, useFeedSearch } from "@/features/feed-search";
import { ApiLikeButton, LikeButton } from "@/features/like-artwork";
import { fetchMockFeedPosts, isMockModeEnabled, subscribeMockDesigns } from "@/shared/mock/mock-data";
import { Header } from "@/widgets/header";

// likedByCurrentUser는 Mock, like는 API 모드의 좋아요다. like가 없으면 버튼을 숨긴다.
type FeedItem = Artwork & { likedByCurrentUser?: boolean; like?: ArtworkLike };

export default function FeedPage() {
  const isMock = isMockModeEnabled();
  const [isLoading, setIsLoading] = useState(true);
  const [artworks, setArtworks] = useState<FeedItem[]>([]);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);
  const { query, setQuery, filteredItems } = useFeedSearch(artworks);

  useEffect(() => {
    let isMounted = true;
    const loadPosts = async () => {
      try {
        const posts: FeedItem[] = isMock ? await fetchMockFeedPosts() : await listArtworks();
        if (isMounted) {
          setArtworks(posts);
          setHasLoadError(false);
        }
      } catch {
        if (isMounted) setHasLoadError(true);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };
    const unsubscribe = isMock ? subscribeMockDesigns(() => void loadPosts()) : undefined;
    void loadPosts();

    return () => {
      isMounted = false;
      unsubscribe?.();
    };
  }, [reloadCount, isMock]);

  const updateLike = (id: string, like: ArtworkLike) =>
    setArtworks((items) => items.map((item) => (item.id === id ? { ...item, like } : item)));

  const searchQuery = query.trim();
  const hasEmptyResults = !isLoading && searchQuery.length > 0 && filteredItems.length === 0;
  const hasNoArtworks = !isLoading && !hasLoadError && artworks.length === 0;
  const contentStateClass = isLoading
    ? "pointer-events-none opacity-0"
    : "opacity-100";

  return (
    <div className="mx-auto min-h-screen w-full max-w-[1920px] overflow-x-clip bg-[#fbfbfb] xl:h-dvh xl:min-h-0 xl:overflow-hidden">
      <div className="flex min-h-screen w-full flex-col xl:h-full xl:min-h-0">
        <Header />

        <main
          aria-busy={isLoading}
          className="no-scrollbar flex min-h-[calc(100dvh-var(--header-height))] w-full flex-1 flex-col items-center px-4 py-6 sm:px-8 xl:h-[calc(100dvh-var(--header-height))] xl:min-h-0 xl:flex-none xl:overflow-y-auto"
        >
          <FeedSearchInput value={query} onChange={setQuery} />

          {hasLoadError && (
            <div role="alert" className="py-12 text-center text-sm text-gray-600">
              <p>{t("작품을 불러오지 못했어요.")}</p>
              <button
                type="button"
                onClick={() => {
                  setHasLoadError(false);
                  setIsLoading(true);
                  setReloadCount((count) => count + 1);
                }}
                className="mt-4 rounded-lg bg-[#5b7fff] px-5 py-2 font-semibold text-white hover:bg-[#4a6ee5]"
              >{t("다시 시도")}</button>
            </div>
          )}

          {hasNoArtworks && (
            <p role="status" className="py-12 text-center text-sm text-gray-600">{t("아직 등록된 작품이 없어요.")}</p>
          )}

          {!hasLoadError && !hasNoArtworks && !hasEmptyResults && (
            <div className="grid w-full max-w-[68rem] shrink-0 items-start">
              <div
                aria-hidden={!isLoading}
                className={[
                  "col-start-1 row-start-1 grid w-full grid-cols-1 justify-items-center gap-6 transition-opacity duration-300 sm:grid-cols-2 lg:grid-cols-3",
                  // 다 불러온 뒤 자리를 차지하면 작품이 적어도 빈 스크롤이 생긴다.
                  isLoading ? "opacity-100" : "hidden",
                ].join(" ")}
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <ArtworkCardSkeleton key={index} />
                ))}
              </div>

              <div
                aria-hidden={isLoading}
                className={[
                  "col-start-1 row-start-1 grid w-full grid-cols-1 justify-items-center gap-6 transition-opacity duration-300 sm:grid-cols-2 lg:grid-cols-3",
                  contentStateClass,
                ].join(" ")}
              >
                {filteredItems.map((artwork) => (
                  <ArtworkCard
                    key={artwork.id}
                    artwork={artwork}
                    likeSlot={
                      isMock ? (
                        <LikeButton
                          artworkId={artwork.id}
                          initialLiked={artwork.likedByCurrentUser}
                        />
                      ) : artwork.like ? (
                        <ApiLikeButton
                          artworkId={artwork.id}
                          like={artwork.like}
                          onChange={(like) => updateLike(artwork.id, like)}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </div>
            </div>
          )}

          {!hasLoadError && hasEmptyResults && <EmptyResult query={searchQuery} />}
        </main>
      </div>
    </div>
  );
}
