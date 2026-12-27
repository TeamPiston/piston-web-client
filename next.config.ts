import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import { validatePublicEnvironment } from "./config/public-environment.mjs";

function apiOrigin() {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_BASE_URL ?? "").origin;
  } catch {
    return "";
  }
}

// 썸네일·STL·GLB·채팅 이미지는 API 호스트(/files)에서 받는다. Mock 모드처럼 주소가 없으면 생략한다.
const api = apiOrigin();
const contentSecurityPolicy = [
  "default-src 'self'",
  // App Router 인라인 스크립트(nonce 없음), drei useGLTF의 Meshopt WASM, 개발 모드 React 디버깅 eval
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // blob: 웹캠 스냅샷·첨부 미리보기·GLB 내장 텍스처
  ["img-src 'self' data: blob:", api].filter(Boolean).join(" "),
  "font-src 'self'",
  // gstatic: Draco 압축 GLB를 만나면 drei가 디코더를 받아 blob: 워커로 돌린다.
  ["connect-src 'self' blob:", api, "https://www.gstatic.com"].filter(Boolean).join(" "),
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  agentRules: false,
  images: { remotePatterns: apiImagePatterns(), minimumCacheTTL: 60 * 60 * 24 * 31 },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      // 같은 키는 뒤 규칙이 덮어쓴다. 재설정 토큰이 Referer로 새지 않게 유지한다.
      {
        source: "/reset-password",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default function config(phase: string): NextConfig {
  if (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER) {
    validatePublicEnvironment(process.env, { allowLocalHttp: phase === PHASE_DEVELOPMENT_SERVER });
  }
  return nextConfig;
}

/** 이미지 최적화는 API 출처만 허용한다. Mock 모드처럼 주소가 없으면 외부 이미지를 최적화하지 않는다. */
function apiImagePatterns(): NonNullable<NonNullable<NextConfig["images"]>["remotePatterns"]> {
  try {
    const { protocol, hostname, port } = new URL(process.env.NEXT_PUBLIC_API_BASE_URL ?? "");
    return [{ protocol: protocol === "http:" ? "http" : "https", hostname, port, pathname: "/**" }];
  } catch {
    return [];
  }
}
