"use client";

import { t } from "@/shared/i18n";
import Link from "next/link";
import { Header } from "@/widgets/header";

export default function NotFoundPage() {
  return (
    <div className="flex min-h-screen w-full flex-col bg-white">
      <Header />
      <main className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center">
        <p className="text-sm font-bold text-[#5B7FFF]">404</p>
        <h1 className="mt-3 text-2xl font-extrabold text-zinc-950">{t("페이지를 찾을 수 없어요")}</h1>
        <p className="mt-3 text-sm text-zinc-500">{t("주소가 잘못되었거나 삭제된 페이지예요.")}</p>
        <Link
          href="/"
          className="mt-8 inline-flex h-12 items-center justify-center rounded-xl bg-[#5B7FFF] px-8 text-sm font-semibold text-white transition-colors hover:bg-[#4a6ee5]"
        >{t("홈으로 가기")}</Link>
      </main>
    </div>
  );
}
