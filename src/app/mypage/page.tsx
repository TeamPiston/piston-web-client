import type { Metadata } from "next";
import { ProtectedRoute } from "@/features/auth-guard";
import MyPage from "@/pages/mypage";

export const metadata: Metadata = { title: "마이페이지" };

export default function MyPageRoute() {
  return (
    <ProtectedRoute>
      <MyPage />
    </ProtectedRoute>
  );
}
