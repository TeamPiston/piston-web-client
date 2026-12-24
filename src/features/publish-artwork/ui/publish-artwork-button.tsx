"use client";

import { t } from "@/shared/i18n";
import { useEffect, useState } from "react";
import { listArtworks, publishArtwork, unpublishArtwork } from "@/entities/artwork";
import { getServerMessages } from "../model/server-messages";
import { PublishArtworkDialog } from "./publish-artwork-dialog";

type PublishState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; artworkId: string | null; busy: boolean; message?: string };

/** 생성한 Meshy 모델을 Feed에 공개하거나 공개를 취소한다. */
export function PublishArtworkButton({ meshyTaskId }: { meshyTaskId: string }) {
  // 모델이 바뀌면 열린 창, 입력값, 메시지, 진행 중이던 요청의 결과를 모두 버린다.
  return <PublishArtworkControls key={meshyTaskId} meshyTaskId={meshyTaskId} />;
}

function PublishArtworkControls({ meshyTaskId }: { meshyTaskId: string }) {
  const [state, setState] = useState<PublishState>({ status: "loading" });
  const [reloadCount, setReloadCount] = useState(0);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listArtworks({ mine: true, signal: controller.signal })
      .then((artworks) => {
        const published = artworks.find((artwork) => artwork.meshyTaskId === meshyTaskId);
        setState({ status: "ready", artworkId: published?.id ?? null, busy: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error" });
      });
    return () => controller.abort();
  }, [meshyTaskId, reloadCount]);

  if (state.status === "loading") {
    return <p role="status" className="mt-2 text-center text-xs text-gray-500">{t("Feed 공개 상태를 확인하는 중이에요.")}</p>;
  }
  if (state.status === "error") {
    return (
      <div className="mt-2 text-center">
        <p role="alert" className="text-xs text-gray-500">{t("Feed 공개 상태를 확인하지 못했어요.")}</p>
        <button
          type="button"
          onClick={() => {
            setState({ status: "loading" });
            setReloadCount((count) => count + 1);
          }}
          className="mt-2 h-10 w-full rounded-lg border border-[#5a7bff] text-sm font-semibold text-[#5a7bff] transition-colors hover:bg-[#5a7bff]/10 disabled:opacity-50"
        >{t("다시 시도")}</button>
      </div>
    );
  }

  const ready = state;
  const published = ready.artworkId !== null;
  async function toggle() {
    if (ready.busy) return;
    if (!ready.artworkId) {
      setState({ ...ready, message: undefined });
      setIsDialogOpen(true);
      return;
    }
    setState({ ...ready, busy: true, message: undefined });
    try {
      await unpublishArtwork(ready.artworkId);
      setState({ status: "ready", artworkId: null, busy: false, message: t("Feed에서 내렸어요.") });
    } catch (cause) {
      setState({ ...ready, busy: false, message: getServerMessages(cause).join(" ") || t("Feed 공개 상태를 바꾸지 못했어요.") });
    }
  }

  /** 실패하면 창이 오류를 보여주도록 그대로 던진다. */
  async function publish(input: { title: string; description?: string }) {
    const artwork = await publishArtwork({ meshyTaskId, ...input });
    setState({ status: "ready", artworkId: artwork.id, busy: false, message: t("Feed에 공개했어요.") });
    setIsDialogOpen(false);
  }

  return (
    <div className="mt-2 text-center">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={ready.busy}
        aria-pressed={published}
        className="h-10 w-full rounded-lg border border-[#5a7bff] text-sm font-semibold text-[#5a7bff] transition-colors hover:bg-[#5a7bff]/10 disabled:opacity-50"
      >
        {published ? t("Feed 공개 취소") : t("Feed에 공개")}
      </button>
      {ready.message && (
        <p role="status" className="mt-1 text-xs text-gray-600">
          {ready.message}
        </p>
      )}
      {isDialogOpen && <PublishArtworkDialog onClose={() => setIsDialogOpen(false)} onPublish={publish} />}
    </div>
  );
}
