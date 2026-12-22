import type { ReactNode } from "react";
import { Header } from "@/widgets/header";

interface CreateWorkspaceLayoutProps {
  history?: ReactNode;
  chat: ReactNode;
  preview: ReactNode;
  versions: ReactNode;
  children?: ReactNode;
}

export function CreateWorkspaceLayout({ history, chat, preview, versions, children }: CreateWorkspaceLayoutProps) {
  return (
    <div className="mx-auto flex min-h-screen w-full max-w-[1920px] flex-col overflow-x-clip bg-white xl:h-dvh xl:min-h-0 xl:overflow-x-hidden xl:overflow-y-auto">
      <Header />
      <main className="relative min-h-[calc(100dvh-var(--header-height))] w-full flex-1 bg-white xl:h-[calc(100dvh-var(--header-height))] xl:min-h-[520px] xl:flex-none xl:overflow-hidden">
        <div className="grid min-h-[calc(100dvh-var(--header-height))] xl:h-full xl:min-h-0 xl:grid-cols-[280px_minmax(0,1fr)_280px] xl:grid-rows-[minmax(0,1fr)] 2xl:grid-cols-[360px_minmax(0,1fr)_360px]">
          <aside aria-hidden={!history} className={history
            ? "absolute inset-0 z-30 bg-black/10 xl:relative xl:inset-auto xl:z-auto xl:min-h-0 xl:border-r xl:border-gray-200 xl:bg-white"
            : "relative hidden min-h-0 border-r border-gray-200 bg-white xl:block"}
          >
            <div id="create-chat-history-menu" hidden={!history} className="h-full w-[min(360px,calc(100vw-28px))] xl:w-full">{history}</div>
          </aside>
          <section className="grid min-h-[calc(100dvh-var(--header-height))] min-w-0 lg:grid-cols-2 xl:min-h-0 xl:grid-rows-[minmax(0,1fr)]">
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
