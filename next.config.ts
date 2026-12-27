import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import { validatePublicEnvironment } from "./config/public-environment.mjs";

const nextConfig: NextConfig = {
  agentRules: false,
  images: { remotePatterns: apiImagePatterns(), minimumCacheTTL: 60 * 60 * 24 * 31 },
  async headers() {
    return [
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
