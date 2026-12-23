"use client";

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
        <Link href="/" className="text-sm text-gray-600 underline underline-offset-4">메인으로 이동</Link>
      </main>
    );
  }

  if (!isMounted || isRestoring || !isLoggedIn) {
    return null;
  }

  return children;
}
