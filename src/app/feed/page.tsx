import type { Metadata } from "next";
import { ProtectedRoute } from "@/features/auth-guard";
import FeedPage from "@/pages/feed";

export const metadata: Metadata = { title: "Feed" };

export default function FeedRoute() {
  return (
    <ProtectedRoute>
      <FeedPage />
    </ProtectedRoute>
  );
}
