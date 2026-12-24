import { t } from "@/shared/i18n";
import { parseArtworkLike } from "@/entities/artwork";
import { apiClient } from "@/shared/api";

/** 좋아요를 누르거나(liked=true) 취소한다. 서버가 센 최신 개수와 상태를 돌려준다. */
export function setArtworkLike(artworkId: string, liked: boolean) {
  const path = `/api/artworks/${encodeURIComponent(artworkId)}/like`;
  const decode = (data: unknown) => {
    const like = parseArtworkLike(data);
    if (!like) throw new Error(t("좋아요 응답 형식이 올바르지 않습니다."));
    return like;
  };
  return liked ? apiClient.post(path, undefined, { decode }) : apiClient.delete(path, { decode });
}
