"use client";

import { useEffect, useState } from "react";
import { listArtworks, publishArtwork, unpublishArtwork } from "@/entities/artwork";
import { ApiError } from "@/shared/api";

type PublishState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; artworkId: string | null; busy: boolean; message?: string };

/** 생성한 Meshy 모델을 Feed에 공개하거나 공개를 취소한다. */
export function PublishArtworkButton({ meshyTaskId, title }: { meshyTaskId: string; title: string }) {
  const [state, setState] = useState<PublishState>({ status: "loading" });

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
  }, [meshyTaskId]);

  if (state.status === "loading") return null;
  if (state.status === "error") {
    return <p className="mt-2 text-center text-xs text-gray-500">Feed 공개 상태를 확인하지 못했어요.</p>;
  }

  const ready = state;
  const published = ready.artworkId !== null;
  async function toggle() {
    if (ready.busy) return;
    setState({ ...ready, busy: true, message: undefined });
    try {
      if (ready.artworkId) {
        await unpublishArtwork(ready.artworkId);
        setState({ status: "ready", artworkId: null, busy: false, message: "Feed에서 내렸어요." });
      } else {
        const artwork = await publishArtwork({ meshyTaskId, title });
        setState({ status: "ready", artworkId: artwork.id, busy: false, message: "Feed에 공개했어요." });
      }
    } catch (cause) {
      setState({ ...ready, busy: false, message: serverMessage(cause) ?? "Feed 공개 상태를 바꾸지 못했어요." });
    }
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
        {published ? "Feed 공개 취소" : "Feed에 공개"}
      </button>
      {ready.message && (
        <p role="status" className="mt-1 text-xs text-gray-600">
          {ready.message}
        </p>
      )}
    </div>
  );
}

function serverMessage(cause: unknown) {
  if (!(cause instanceof ApiError) || typeof cause.data !== "object" || cause.data === null) return null;
  const { message } = cause.data as { message?: unknown };
  return typeof message === "string" ? message : null;
}
