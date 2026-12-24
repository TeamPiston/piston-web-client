"use client";

import { t } from "@/shared/i18n";
import { Check, Circle } from "lucide-react";

export interface InputRule {
  label: string;
  met: boolean;
}

/** 입력 조건별 충족 여부. 색 외에 아이콘과 보조기술용 글자로도 구분하고, 바뀐 조건만 알린다. */
export function InputRules({ rules }: { rules: InputRule[] }) {
  return (
    <ul aria-live="polite" className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      {rules.map(({ label, met }) => (
        <li
          key={label}
          aria-atomic="true"
          className={`relative flex items-center gap-1 ${met ? "font-medium text-green-700" : "text-gray-600"}`}
        >
          {met
            ? <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" strokeWidth={3} />
            : <Circle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
          {label}
          <span className="sr-only">{met ? t(" 충족") : t(" 미충족")}</span>
        </li>
      ))}
    </ul>
  );
}
