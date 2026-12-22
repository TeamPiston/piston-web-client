"use client";

import type { PrintSettings } from "@/entities/print";

type NumberKey =
  | "layerHeight"
  | "infillDensity"
  | "wallLoops"
  | "topLayers"
  | "bottomLayers"
  | "nozzleTemp"
  | "bedTemp";

interface NumberField {
  key: NumberKey;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  /** 빈칸일 때 서버가 쓰는 QIDI 기본값 */
  fallback: string;
}

/** 서버(QIDI X-Max 4 0.4mm 노즐·PLA)가 받는 범위와 같다. */
const NUMBER_FIELDS: NumberField[] = [
  {
    key: "layerHeight",
    label: "층 높이",
    unit: "mm",
    min: 0.08,
    max: 0.32,
    step: 0.01,
    fallback: "0.2",
  },
  {
    key: "infillDensity",
    label: "채움 밀도",
    unit: "%",
    min: 0,
    max: 100,
    step: 1,
    fallback: "15",
  },
  {
    key: "wallLoops",
    label: "벽 개수",
    unit: "개",
    min: 1,
    max: 10,
    step: 1,
    fallback: "2",
  },
  {
    key: "topLayers",
    label: "윗면 층 수",
    unit: "층",
    min: 0,
    max: 20,
    step: 1,
    fallback: "5",
  },
  {
    key: "bottomLayers",
    label: "바닥면 층 수",
    unit: "층",
    min: 0,
    max: 20,
    step: 1,
    fallback: "3",
  },
  {
    key: "nozzleTemp",
    label: "노즐 온도",
    unit: "°C",
    min: 190,
    max: 240,
    step: 1,
    fallback: "220",
  },
  {
    key: "bedTemp",
    label: "베드 온도",
    unit: "°C",
    min: 40,
    max: 80,
    step: 1,
    fallback: "55",
  },
];

const INFILL_PATTERNS: [string, string][] = [
  ["grid", "격자"],
  ["gyroid", "자이로이드"],
  ["honeycomb", "벌집"],
  ["cubic", "큐빅"],
  ["triangles", "삼각형"],
  ["line", "직선"],
  ["zig-zag", "지그재그"],
  ["lightning", "번개(속을 거의 비움)"],
  ["adaptivecubic", "적응형 큐빅"],
  ["tri-hexagon", "삼각-육각"],
  ["concentric", "동심원"],
  ["3dhoneycomb", "3D 벌집"],
];

export type PrintSettingsDraft = Partial<Record<NumberKey, string>> &
  Pick<PrintSettings, "infillPattern" | "supportType" | "brim" | "ironing">;

/** 빈칸이거나 범위 안의 값(층 높이는 소수 둘째 자리까지, 나머지는 정수)이면 true. */
function isValid({ min, max, step }: NumberField, text = "") {
  if (!text.trim()) return true;
  const value = Number(text);
  const decimals = step < 1 ? 2 : 0;
  return (
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    Number(value.toFixed(decimals)) === value
  );
}

/** 입력값을 서버 형식으로 바꾼다. 범위를 벗어난 칸이 있으면 null. */
export function toPrintSettings(
  draft: PrintSettingsDraft,
): PrintSettings | null {
  const settings: PrintSettings = {};
  for (const field of NUMBER_FIELDS) {
    const text = draft[field.key]?.trim();
    if (!isValid(field, text)) return null;
    if (text) settings[field.key] = Number(text);
  }
  if (draft.infillPattern) settings.infillPattern = draft.infillPattern;
  if (draft.supportType) settings.supportType = draft.supportType;
  if (draft.brim) settings.brim = draft.brim;
  if (draft.ironing) settings.ironing = true;
  return settings;
}

const inputClass =
  "h-9 w-full rounded-lg border border-gray-300 bg-white px-2 text-sm aria-[invalid=true]:border-red-500";

/** 출력 확인창의 세부 설정. 빈칸·기본 선택은 QIDI 기본값으로 출력한다. */
export function PrintSettingsFields({
  draft,
  support,
  onChange,
}: {
  draft: PrintSettingsDraft;
  support: boolean;
  onChange: (draft: PrintSettingsDraft) => void;
}) {
  const set = (patch: PrintSettingsDraft) => onChange({ ...draft, ...patch });
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-semibold">
        세부 설정
      </summary>
      <p className="mt-1 text-xs text-gray-500">
        빈칸은 흐리게 보이는 기본값으로 출력해요. 층을 얇게 하거나 채움·벽을
        늘리면 더 오래 걸려요.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3">
        {NUMBER_FIELDS.map((field) => (
          <label
            key={field.key}
            className="flex flex-col gap-1 text-xs text-gray-600"
          >
            {field.label} ({field.min}~{field.max}
            {field.unit})
            <input
              type="number"
              inputMode="decimal"
              min={field.min}
              max={field.max}
              step={field.step}
              placeholder={field.fallback}
              value={draft[field.key] ?? ""}
              onChange={(event) => set({ [field.key]: event.target.value })}
              aria-invalid={!isValid(field, draft[field.key])}
              className={`${inputClass} text-right`}
            />
          </label>
        ))}
        <label className="flex flex-col gap-1 text-xs text-gray-600">
          채움 패턴
          <select
            value={draft.infillPattern ?? ""}
            onChange={(event) =>
              set({ infillPattern: event.target.value || undefined })
            }
            className={inputClass}
          >
            <option value="">기본(격자)</option>
            {INFILL_PATTERNS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-gray-600">
          브림(바닥 테두리)
          <select
            value={draft.brim ?? ""}
            onChange={(event) =>
              set({
                brim: (event.target.value ||
                  undefined) as PrintSettingsDraft["brim"],
              })
            }
            className={inputClass}
          >
            <option value="">기본(자동)</option>
            <option value="none">없음</option>
            <option value="outer">바깥쪽</option>
          </select>
        </label>
        <label
          className={`flex flex-col gap-1 text-xs ${support ? "text-gray-600" : "text-gray-400"}`}
        >
          서포트 모양
          <select
            value={draft.supportType ?? ""}
            disabled={!support}
            onChange={(event) =>
              set({
                supportType: (event.target.value ||
                  undefined) as PrintSettingsDraft["supportType"],
              })
            }
            className={inputClass}
          >
            <option value="">기본(트리)</option>
            <option value="normal">일반(격자)</option>
          </select>
        </label>
        <label className="flex items-center gap-2 self-end text-sm">
          <input
            type="checkbox"
            checked={draft.ironing ?? false}
            onChange={(event) => set({ ironing: event.target.checked })}
          />
          윗면 다림질(매끈하게)
        </label>
      </div>
    </details>
  );
}
