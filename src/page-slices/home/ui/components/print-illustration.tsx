"use client";

import { t } from "@/shared/i18n";
import styles from "./print-illustration.module.css";

// PISTON 로고(36×36)를 6배로 키워 출력판(y=330) 위에 올린다.
const LOGO_PATH =
  "M36 6.642C36 7.392 35.392 8 34.642 8H22.501C21.751 8 21.143 8.608 21.143 9.358V13.778C21.143 14.528 21.751 15.136 22.501 15.136H34.642C35.392 15.136 36 15.744 36 16.494V34.642C36 35.392 35.392 36 34.642 36H1.358C.608 36 0 35.392 0 34.642V16.494C0 15.744 .608 15.136 1.358 15.136H13.499C14.249 15.136 14.857 14.528 14.857 13.778V9.358C14.857 8.608 14.249 8 13.499 8H1.358C.608 8 0 7.392 0 6.642V1.358C0 .608 .608 0 1.358 0H34.642C35.392 0 36 .608 36 1.358V6.642Z";

export function PrintIllustration() {
  return (
    <svg
      viewBox="0 0 480 400"
      role="img"
      aria-label={t("3D 프린터가 PISTON 로고를 아래부터 채워 가는 그림")}
      className="h-auto w-full"
    >
      <defs>
        <clipPath id="printed-layers">
          <rect x="132" y="114" width="216" height="216" className={styles.layers} />
        </clipPath>
      </defs>

      <ellipse cx="240" cy="372" rx="200" ry="10" fill="#eef0f6" />

      <path d="M72 356V48a16 16 0 0 1 16-16h304a16 16 0 0 1 16 16v308" fill="none" stroke="#1f2130" strokeWidth="14" strokeLinecap="round" />
      <rect x="104" y="330" width="272" height="14" rx="7" fill="#1f2130" />
      <rect x="56" y="352" width="368" height="20" rx="10" fill="#1f2130" />

      <path d={LOGO_PATH} transform="translate(132 114) scale(6)" fill="#eef1ff" />
      <g clipPath="url(#printed-layers)">
        <path d={LOGO_PATH} transform="translate(132 114) scale(6)" fill="#5a7bff" />
      </g>

      <g className={styles.gantry}>
        <rect x="72" y="68" width="336" height="10" rx="5" fill="#9ca3b8" />
        <g className={styles.head}>
          <rect x="216" y="52" width="48" height="42" rx="10" fill="#1f2130" />
          <circle cx="240" cy="72" r="7" fill="#5a7bff" />
          <path d="M230 94h20l-7 20h-6z" fill="#f59e42" />
        </g>
      </g>
    </svg>
  );
}
