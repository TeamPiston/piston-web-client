"use client";

import { t } from "@/shared/i18n";
import { CircleUserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type MouseEvent } from "react";
import { SessionRestoreNotice, useAuth } from "@/entities/session";
import { PistonLogo } from "@/shared/ui";
import { LanguageSelect } from "@/shared/ui/language-select";
import { LoginRequiredModal } from "./login-required-modal";

const navigationItems = [
  { href: "/create", label: "Create" },
  // The Feed and MyPage routes can preload viewer code on lightweight pages.
  { href: "/feed", label: "Feed", prefetch: false },
];

const subscribeToMount = () => () => {};
const getClientMountState = () => true;
const getServerMountState = () => false;

export function Header() {
  const pathname = usePathname();
  const { isLoggedIn, isRestoring, restoreFailure } = useAuth();
  const isMounted = useSyncExternalStore(
    subscribeToMount,
    getClientMountState,
    getServerMountState,
  );
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);

  // 확인하지 못한 동안에는 로그아웃으로 단정하지 않는다.
  const isUnconfirmed = !isMounted || isRestoring || !!restoreFailure;

  const handleNavigation = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isUnconfirmed && !isLoggedIn) {
      event.preventDefault();
      setIsLoginModalOpen(true);
    }
  };

  return (
    <>
      <header className="sticky top-0 z-20 grid h-[var(--header-height)] w-full shrink-0 grid-cols-[1fr_auto] items-center border-b border-gray-200 bg-white/85 px-4 backdrop-blur-sm sm:grid-cols-3 sm:px-8 lg:px-12 py-2">
        <Link
          href="/"
          aria-label={t("PISTON 메인으로 이동")}
          className="col-start-1 row-start-1 justify-self-start"
        >
          <PistonLogo />
        </Link>

        <nav
          aria-label={t("주 메뉴")}
          className="col-span-2 row-start-2 flex w-full max-w-[260px] items-center justify-around justify-self-center text-lg font-medium text-gray-700 sm:col-span-1 sm:col-start-2 sm:row-start-1"
        >
          {navigationItems.map((item) => {
            const isActive = pathname === item.href;

            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={item.prefetch}
                onClick={handleNavigation}
                className={
                  isActive
                    ? "font-semibold text-blue-500"
                    : "transition-colors hover:text-gray-950"
                }
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="col-start-2 row-start-1 flex items-center gap-2 justify-self-end sm:col-start-3 sm:gap-3">
          {isMounted && <LanguageSelect />}
          {isMounted && isLoggedIn ? (
            <Link
              href="/mypage"
              prefetch={false}
              aria-label={t("마이페이지")}
              title={t("마이페이지")}
              className="text-[#5a7bff] transition-colors hover:text-[#4a6ee5]"
            >
              <CircleUserRound className="h-8 w-8" strokeWidth={1.6} aria-hidden="true" />
            </Link>
          ) : isUnconfirmed ? (
            <span
              aria-hidden="true"
              className="select-none rounded-lg bg-gray-100 px-4 py-1.5 text-sm font-medium text-transparent"
            >{t("로그인")}</span>
          ) : (
            <Link
              href="/login"
              className="rounded-lg bg-[#1e1e1e] px-4 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
            >{t("로그인")}</Link>
          )}
        </div>
      </header>
      {isMounted && !isLoggedIn && restoreFailure && (
        <div className="border-b border-gray-200 bg-white px-4 py-3">
          <SessionRestoreNotice />
        </div>
      )}
      <LoginRequiredModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
      />
    </>
  );
}
