import { t } from "@/shared/i18n";
import { apiClient } from "@/shared/api";
import type { Artwork } from "../model/artwork";

export interface ArtworkLike {
  likeCount: number;
  /** 내가 좋아요를 눌렀는지 */
  liked: boolean;
}

/** 서버(GET /api/artworks)의 Feed 공개 작품. stlUrl은 서버의 modelUrl이다. */
export interface PublishedArtwork extends Artwork {
  description: string;
  /** 내가 공개한 작품인지 */
  mine: boolean;
  meshyTaskId: string;
  glbUrl?: string;
  /** 컬러로 출력할 수 있는지 */
  colored: boolean;
  createdAt: string;
  /** 좋아요를 지원하지 않는 서버의 응답에는 없다. */
  like?: ArtworkLike;
}

const optionalString = (value: unknown) => (typeof value === "string" && value ? value : undefined);

/** 응답의 좋아요 값. 하나라도 없거나 형식이 다르면 undefined. */
export function parseArtworkLike(value: unknown): ArtworkLike | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { likeCount, liked } = value as Record<string, unknown>;
  return typeof likeCount === "number" && Number.isInteger(likeCount) && likeCount >= 0 && typeof liked === "boolean"
    ? { likeCount, liked }
    : undefined;
}

function decodeArtwork(value: unknown): PublishedArtwork {
  if (typeof value !== "object" || value === null) throw new Error(t("작품 응답 형식이 올바르지 않습니다."));
  const data = value as Record<string, unknown>;
  const { id, title, author, modelUrl, meshyTaskId } = data;
  if ([id, title, author, modelUrl, meshyTaskId].some((field) => typeof field !== "string")) {
    throw new Error(t("작품 응답 형식이 올바르지 않습니다."));
  }
  return {
    id: id as string,
    title: title as string,
    author: author as string,
    stlUrl: modelUrl as string,
    meshyTaskId: meshyTaskId as string,
    description: typeof data.description === "string" ? data.description : "",
    mine: data.mine === true,
    thumbnailUrl: optionalString(data.thumbnailUrl),
    glbUrl: optionalString(data.glbUrl),
    colored: data.colored === true,
    createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
    like: parseArtworkLike(data),
  };
}

function decodeArtworks(value: unknown) {
  if (!Array.isArray(value)) throw new Error(t("작품 목록 응답 형식이 올바르지 않습니다."));
  return value.map(decodeArtwork);
}

/** Feed 공개 작품(최신순). mine이면 내가 공개한 작품만. */
export function listArtworks({ mine = false, signal }: { mine?: boolean; signal?: AbortSignal } = {}) {
  return apiClient.get(`/api/artworks${mine ? "?mine=true" : ""}`, { signal, cache: "no-store", decode: decodeArtworks });
}

export function getArtwork(id: string, signal?: AbortSignal) {
  return apiClient.get(`/api/artworks/${encodeURIComponent(id)}`, { signal, cache: "no-store", decode: decodeArtwork });
}

/** 내 Meshy 모델을 Feed에 공개한다. */
export function publishArtwork(input: { meshyTaskId: string; title: string; description?: string }) {
  return apiClient.post("/api/artworks", input, { decode: decodeArtwork });
}

export function unpublishArtwork(id: string) {
  return apiClient.delete(`/api/artworks/${encodeURIComponent(id)}`);
}
