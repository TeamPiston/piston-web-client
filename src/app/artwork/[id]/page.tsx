import { localizedTitle } from "@/shared/i18n/server";
import { notFound } from "next/navigation";
import {
  getMockArtworkDetailById,
  MOCK_ARTWORK_DETAILS,
} from "@/entities/artwork";
import { ProtectedRoute } from "@/features/auth-guard";
import ArtworkDetailPage, { ApiArtworkDetailPage, MockOwnedArtworkPage } from "@/pages/artwork-detail";
import { isMockModeEnabled, isMockOwnedDesignId } from "@/shared/mock/mock-data";

export function generateMetadata() {
  return localizedTitle("작품 상세");
}

interface ArtworkDetailRouteProps {
  params: Promise<{ id: string }>;
}

export function generateStaticParams() {
  return MOCK_ARTWORK_DETAILS.map(({ id }) => ({ id }));
}

export default async function ArtworkDetailRoute({
  params,
}: ArtworkDetailRouteProps) {
  const { id } = await params;
  // API 모드의 Feed 작품은 서버(GET /api/artworks/:id)에서 불러온다.
  if (!isMockModeEnabled()) {
    return (
      <ProtectedRoute>
        <ApiArtworkDetailPage id={id} />
      </ProtectedRoute>
    );
  }
  if (isMockOwnedDesignId(id)) {
    return (
      <ProtectedRoute>
        <MockOwnedArtworkPage designId={id} />
      </ProtectedRoute>
    );
  }
  const artwork = getMockArtworkDetailById(id);

  if (!artwork) {
    notFound();
  }

  return (
    <ProtectedRoute>
      <ArtworkDetailPage artwork={artwork} />
    </ProtectedRoute>
  );
}
