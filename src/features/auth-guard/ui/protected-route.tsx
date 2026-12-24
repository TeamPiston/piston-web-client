"use client";

import { t } from "@/shared/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { SessionRestoreNotice, useAuth } from "@/entities/session";

const subscribeToMount = () => () => {};
const getClientMountState = () => true;
const getServerMountState = () => false;

interface ProtectedRouteProps {
  children: ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const router = useRouter();
  const { isLoggedIn, isRestoring, restoreFailure } = useAuth();
  const isMounted = useSyncExternalStore(
    subscribeToMount,
    getClientMountState,
    getServerMountState,
  );

  useEffect(() => {
    if (isMounted && !isRestoring && !isLoggedIn && !restoreFailure) {
      router.replace("/login");
    }
  }, [isLoggedIn, isMounted, isRestoring, restoreFailure, router]);

  if (isMounted && !isLoggedIn && restoreFailure) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4">
        <SessionRestoreNotice />
        <Link href="/" className="text-sm text-gray-600 underline underline-offset-4">{t("메인으로 이동")}</Link>
      </main>
    );
  }

  if (!isMounted || isRestoring) {
    return <p role="status" className="mx-auto py-10 text-sm text-gray-600">{t("로그인 상태를 확인하는 중이에요.")}</p>;
  }

  // 로그인 화면으로 이동하는 동안에는 아무것도 보여 주지 않는다.
  if (!isLoggedIn) return null;

  return children;
}
