"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Header } from "@/widgets/header";

interface CreateWorkspaceLayoutProps {
  history?: ReactNode;
  /** 닫히는 동안에도 목록이 보이도록, 내용과 열림 여부를 따로 받는다. */
  historyOpen?: boolean;
  /** 좁은 화면에서 목록 바깥을 눌렀을 때 */
  onDismissHistory?: () => void;
  chat: ReactNode;
  preview: ReactNode;
  versions: ReactNode;
  children?: ReactNode;
  isBusy?: boolean;
  resultKey?: string;
}

export function CreateWorkspaceLayout({ history, historyOpen = Boolean(history), onDismissHistory, chat, preview, versions, children, isBusy = false, resultKey }: CreateWorkspaceLayoutProps) {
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
        {/* 칸 수를 그대로 두고 너비만 바꿔야 여닫는 움직임이 이어진다. */}
        <div className={`grid min-h-[calc(100dvh-var(--header-height))] xl:h-full xl:min-h-0 xl:grid-rows-[minmax(0,1fr)] motion-safe:xl:transition-[grid-template-columns] motion-safe:xl:duration-300 motion-safe:xl:ease-out ${historyOpen
          ? "xl:grid-cols-[280px_minmax(0,1fr)_280px] 2xl:grid-cols-[320px_minmax(0,1fr)_320px]"
          : "xl:grid-cols-[0px_minmax(0,1fr)_280px] 2xl:grid-cols-[0px_minmax(0,1fr)_320px]"}`}>
          <aside aria-hidden={!historyOpen}
            onClick={(event) => { if (event.target === event.currentTarget) onDismissHistory?.(); }}
            onKeyDown={(event) => { if (event.key === "Escape") onDismissHistory?.(); }}
            className={"absolute inset-0 z-30 overflow-hidden bg-black/10 motion-safe:transition-[opacity,visibility] motion-safe:duration-300 xl:relative xl:inset-auto xl:z-auto xl:min-h-0 xl:min-w-0 xl:bg-white xl:opacity-100 " +
              (historyOpen ? "visible opacity-100 xl:border-r xl:border-gray-200" : "invisible opacity-0")}
          >
            <div id="create-chat-history-menu" inert={!historyOpen} className={"h-full w-[min(360px,calc(100vw-28px))] motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out xl:w-[280px] 2xl:w-[320px] " +
              (historyOpen ? "translate-x-0" : "-translate-x-full")}>{history}</div>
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
