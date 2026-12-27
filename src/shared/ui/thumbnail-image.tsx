"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";

function originOf(url: string) {
  try {
    // blob: 주소의 origin은 만든 페이지의 출처라서 쓰지 않는다.
    const { protocol, host } = new URL(url);
    return protocol + "//" + host;
  } catch {
    return null;
  }
}

// next.config.ts의 images.remotePatterns와 같은 출처만 최적화할 수 있다.
const API_ORIGIN = originOf(process.env.NEXT_PUBLIC_API_BASE_URL ?? "");

type ThumbnailImageProps = Omit<ImageProps, "src" | "alt" | "unoptimized" | "onError"> & {
  src: string;
  /** 원본까지 불러오지 못했을 때 부른다. */
  onError?: () => void;
};

/** 서버 썸네일을 표시 크기에 맞춰 받는다. 최적화가 실패하면(한도 초과 등) 원본을 한 번 더 시도한다. */
export function ThumbnailImage({ src, onError, ...props }: ThumbnailImageProps) {
  const [unoptimizedSrc, setUnoptimizedSrc] = useState<string | null>(null);
  const unoptimized = unoptimizedSrc === src || API_ORIGIN === null || originOf(src) !== API_ORIGIN;

  return (
    <Image
      // 새 img로 바꿔, 실패한 최적화 요청의 늦은 이벤트가 원본에 섞이지 않게 한다.
      key={unoptimized ? "original" : "optimized"}
      {...props}
      src={src}
      alt=""
      unoptimized={unoptimized}
      onError={() => {
        if (unoptimized) onError?.();
        else setUnoptimizedSrc(src);
      }}
    />
  );
}
