import { Header } from "@/widgets/header";
import { TermsAgreement } from "@/features/auth-register";

export default function RegisterTermsPage() {
  return (
    <div className="relative flex h-dvh w-full flex-col overflow-x-hidden bg-white">
      {/* 상단 공통 헤더 */}
      <Header />

      {/* 중앙 메인 콘텐츠 영역 */}
      <main className="flex min-h-0 flex-1 flex-col items-center justify-[safe_center] overflow-y-auto px-4 py-4 sm:py-8">
        <TermsAgreement />
      </main>
    </div>
  );
}
