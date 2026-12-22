"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Header } from "@/widgets/header";

interface CreateWorkspaceLayoutProps {
  history?: ReactNode;
  /** 좁은 화면에서 목록 바깥을 눌렀을 때 */
  onDismissHistory?: () => void;
  chat: ReactNode;
  preview: ReactNode;
  versions: ReactNode;
  children?: ReactNode;
  isBusy?: boolean;
  resultKey?: string;
}

export function CreateWorkspaceLayout({ history, onDismissHistory, chat, preview, versions, children, isBusy = false, resultKey }: CreateWorkspaceLayoutProps) {
  const contentRef = useRef<HTMLElement>(null);
  const isWaitingRef = useRef(false);
  const previousKeyRef = useRef(resultKey);

  // 채팅과 미리보기가 위아래로 놓이는 좁은 화면에서는 새 결과가 화면 밖에 생기므로 그쪽으로 옮겨 준다.
  useEffect(() => {
    if (isBusy) isWaitingRef.current = true;
    const hasNewResult = Boolean(resultKey) && resultKey !== previousKeyRef.current;
    previousKeyRef.current = resultKey;
    if (!hasNewResult || !isWaitingRef.current) return;
    isWaitingRef.current = false;
    const preview = contentRef.current?.children[1];
    if (!preview || !window.matchMedia("(max-width: 63.999rem)").matches) return;
    const headerHeight = document.querySelector("header")?.offsetHeight ?? 0;
    window.scrollTo({
      top: preview.getBoundingClientRect().top + window.scrollY - headerHeight,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [isBusy, resultKey]);

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1920px] flex-col overflow-x-clip bg-white xl:h-dvh xl:min-h-0 xl:overflow-x-hidden xl:overflow-y-auto">
      <Header />
      <main className="relative min-h-[calc(100dvh-var(--header-height))] w-full flex-1 bg-white xl:h-[calc(100dvh-var(--header-height))] xl:min-h-[520px] xl:flex-none xl:overflow-hidden">
        {/* 대화 기록을 닫으면 그 칸을 비워 두지 않고 채팅과 미리보기에 나눠 준다. */}
        <div className={`grid min-h-[calc(100dvh-var(--header-height))] xl:h-full xl:min-h-0 xl:grid-rows-[minmax(0,1fr)] ${history
          ? "xl:grid-cols-[280px_minmax(0,1fr)_280px] 2xl:grid-cols-[320px_minmax(0,1fr)_320px]"
          : "xl:grid-cols-[minmax(0,1fr)_280px] 2xl:grid-cols-[minmax(0,1fr)_320px]"}`}>
          <aside aria-hidden={!history}
            onClick={(event) => { if (event.target === event.currentTarget) onDismissHistory?.(); }}
            onKeyDown={(event) => { if (event.key === "Escape") onDismissHistory?.(); }}
            className={history
            ? "absolute inset-0 z-30 bg-black/10 xl:relative xl:inset-auto xl:z-auto xl:min-h-0 xl:border-r xl:border-gray-200 xl:bg-white"
            : "hidden"}
          >
            <div id="create-chat-history-menu" hidden={!history} className="h-full w-[min(360px,calc(100vw-28px))] xl:w-full">{history}</div>
          </aside>
          <section ref={contentRef} className="grid min-h-[calc(100dvh-var(--header-height))] min-w-0 lg:grid-cols-2 xl:min-h-0 xl:grid-rows-[minmax(0,1fr)]">
            {chat}
            {preview}
          </section>
          {versions}
        </div>
      </main>
      {children}
    </div>
  );
}
