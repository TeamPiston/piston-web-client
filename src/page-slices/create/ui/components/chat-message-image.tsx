"use client";

import { t } from "@/shared/i18n";
import Image from "next/image";
import { ImageOff } from "lucide-react";
import { useEffect, useState } from "react";
import { supportedMessageImageUrl } from "../../model/create-chat-messages";
import type { ChatMessageImage as ImageSource } from "../../model/types";

export function ChatMessageImage({ image }: { image: ImageSource }) {
  const file = "file" in image ? image.file : null;
  const [local, setLocal] = useState<{ file: File; url: string | null } | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return;
    // The composer owns a different URL. This message owns its URL until it is removed.
    let url: string | null = null;
    try {
      url = URL.createObjectURL(file);
    } catch {
      // Retain the accessible fallback if the browser cannot construct a preview.
    }
    let active = true;
    queueMicrotask(() => { if (active) setLocal({ file, url }); });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);

  const remote = "url" in image ? image.url : null;
  const src = remote && supportedMessageImageUrl(remote) ? remote : file && local?.file === file ? local.url : null;
  if (!src || failedUrl === src) {
    return (
      <div className="flex max-w-full items-center gap-2 rounded-lg bg-white/90 p-3 text-xs text-gray-700">
        <ImageOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-all">{image.name} · {file && local?.file !== file ? t("미리보기 준비 중") : t("이미지 미리보기를 표시할 수 없어요.")}</span>
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={image.name}
      width={240}
      height={180}
      unoptimized
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(src)}
      className="max-h-60 w-full max-w-60 rounded-lg bg-white object-contain"
    />
  );
}
