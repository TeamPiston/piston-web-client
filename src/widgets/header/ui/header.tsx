"use client";

import { CircleUserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore, type MouseEvent } from "react";
import { useAuth } from "@/entities/session";
import { isMockModeEnabled } from "@/shared/mock/mock-data";
import { PistonLogo } from "@/shared/ui";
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
  const isMockMode = isMockModeEnabled();
  const { isLoggedIn } = useAuth();
  const isMounted = useSyncExternalStore(
    subscribeToMount,
    getClientMountState,
    getServerMountState,
  );
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);

  const handleNavigation = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isMounted || !isLoggedIn) {
      event.preventDefault();
      setIsLoginModalOpen(true);
    }
  };

  return (
    <>
      <header className={`sticky top-0 z-20 grid h-[var(--header-height)] w-full shrink-0 grid-cols-[1fr_auto] items-center border-b border-gray-200 bg-white/85 px-4 backdrop-blur-sm sm:grid-cols-3 sm:px-8 lg:px-12 ${isMockMode ? "py-0.5 sm:py-1" : "py-2"}`}>
        <Link
          href="/"
          aria-label="PISTON 메인으로 이동"
          className="col-start-1 row-start-1 justify-self-start"
        >
          <PistonLogo />
        </Link>

        <nav
          aria-label="주 메뉴"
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

        {isMounted && isLoggedIn ? (
          <Link
            href="/mypage"
            prefetch={false}
            aria-label="마이페이지"
            title="마이페이지"
            className="col-start-2 row-start-1 justify-self-end text-[#5a7bff] transition-colors hover:text-[#4a6ee5] sm:col-start-3"
          >
            <CircleUserRound className="h-8 w-8" strokeWidth={1.6} aria-hidden="true" />
          </Link>
        ) : (
          <Link
            href="/login"
            className="col-start-2 row-start-1 justify-self-end rounded-lg bg-[#1e1e1e] px-4 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-90 sm:col-start-3"
          >
            로그인
          </Link>
        )}
        {isMockMode && (
          <p lang="ko" className="col-span-full row-start-3 justify-self-center rounded-md bg-blue-50 px-2 py-0.5 text-center text-xs leading-4 break-keep text-blue-900 sm:row-start-2">
            PISTON 데모 버전입니다. 실제 서버 연동 및 3D 프린터 출력은 지원하지 않습니다.
          </p>
        )}
      </header>
      <LoginRequiredModal
        isOpen={isLoginModalOpen}
        onClose={() => setIsLoginModalOpen(false)}
      />
    </>
  );
}
