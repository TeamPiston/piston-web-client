"use client";

import Link from "next/link";
import { PrintIllustration } from "./print-illustration";
import { useStartHref } from "./use-start-href";

export function HeroSection() {
  const startHref = useStartHref();
  // Feed는 로그인한 사용자만 볼 수 있어, 로그인 전에는 버튼 문구로 알려 준다.
  const isLoggedIn = startHref === "/create";

  return (
    <section className="px-6 py-14 sm:px-8 md:py-16 [@media(max-height:500px)]:py-8 lg:flex lg:min-h-[min(680px,calc(100dvh-var(--header-height)))] lg:items-center">
      <div className="mx-auto grid w-full max-w-[1040px] grid-cols-1 items-center gap-12 md:grid-cols-2 md:gap-8 lg:gap-16">
        <div className="stagger text-center md:text-left">
          <h1 className="text-[34px] font-bold leading-[1.25] tracking-tight text-zinc-950 lg:text-[48px]">
            말 한마디로
            <br />
            3D 출력까지
          </h1>
          <p className="mx-auto mt-5 max-w-[380px] text-[15px] leading-7 text-zinc-600 md:mx-0 lg:text-base lg:leading-8">
            만들고 싶은 걸 적으면 AI가 3D 모델을 만들고, 연결해 둔 프린터에서 바로 출력해요.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3 md:justify-start">
            <Link
              href={startHref}
              className="inline-flex h-12 items-center justify-center rounded-xl bg-[#5a7bff] px-7 sm:px-9 text-[15px] font-semibold text-white transition hover:bg-[#4a6ee5]"
            >
              시작하기
            </Link>
            <Link
              href={isLoggedIn ? "/feed" : "/login"}
              className="inline-flex h-12 items-center justify-center rounded-xl border border-zinc-200 px-5 sm:px-7 text-[15px] font-semibold text-zinc-800 transition hover:bg-zinc-50"
            >
              {isLoggedIn ? "Feed 둘러보기" : "로그인하고 Feed 보기"}
            </Link>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[400px]">
          <PrintIllustration />
        </div>
      </div>
    </section>
  );
}
