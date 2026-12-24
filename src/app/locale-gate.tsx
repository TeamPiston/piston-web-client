"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import type { Locale } from "@/shared/i18n/locale";

const subscribe = () => () => {};

/** 서버는 한국어로만 그린다. 다른 언어는 브라우저에서 처음 그려 hydration 불일치를 피한다. */
export function LocaleGate({ locale, children }: { locale: Locale; children: ReactNode }) {
  const isClient = useSyncExternalStore(subscribe, () => true, () => false);
  return locale === "ko" || isClient ? children : null;
}
