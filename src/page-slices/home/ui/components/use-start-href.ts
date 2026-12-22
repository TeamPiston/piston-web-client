"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/entities/session";

export function useStartHref() {
  const { isLoggedIn } = useAuth();
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => setIsMounted(true));

    return () => window.cancelAnimationFrame(frameId);
  }, []);

  return isMounted && isLoggedIn ? "/create" : "/login";
}
