"use client";

import { t } from "@/shared/i18n";
import Link from "next/link";
import { PistonLogo } from "@/shared/ui";

const footerLinks = [
  { label: "Create", href: "/create" },
  { label: "Feed", href: "/feed" },
  { get label() { return t("이용약관"); }, href: "/register" },
  { get label() { return t("프린터 관리"); }, href: "/mypage?tab=printer", prefetch: false },
];

export function FooterSection() {
  return (
    <footer className="border-t border-zinc-100 bg-[#fbfbfb] px-6 py-14 sm:px-8">
      <div className="mx-auto grid max-w-[1040px] gap-10 md:grid-cols-[1fr_auto]">
        <div>
          <PistonLogo height={22} />
          <p className="mt-4 text-sm font-extrabold text-zinc-900">{t("아이디어가 출력이 되는 가장 빠른 방법")}</p>
          <p className="mt-3 max-w-md text-xs font-medium leading-6 text-zinc-500">{t("말로 설명하면 AI가 3D 모델을 만들고, 연결된 프린터로 바로 출력하는 서비스입니다.")}</p>
          <p className="mt-6 text-xs font-medium text-zinc-400">
            © 2026 PISTON. All rights reserved.
          </p>
        </div>
        <nav className="flex flex-col gap-3 text-xs font-semibold text-zinc-500">
          <p className="mb-1 font-extrabold text-zinc-900">{t("서비스")}</p>
          {footerLinks.map((link) => (
            <Link key={link.label} href={link.href} prefetch={link.prefetch} className="-my-1 py-1 transition hover:text-zinc-950">
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
