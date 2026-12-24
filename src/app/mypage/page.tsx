import { localizedTitle } from "@/shared/i18n/server";
import { ProtectedRoute } from "@/features/auth-guard";
import MyPage from "@/pages/mypage";

export function generateMetadata() {
  return localizedTitle("마이페이지");
}

export default function MyPageRoute() {
  return (
    <ProtectedRoute>
      <MyPage />
    </ProtectedRoute>
  );
}
