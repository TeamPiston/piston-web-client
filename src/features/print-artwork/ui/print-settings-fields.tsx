"use client";

import { t } from "@/shared/i18n";
import { useId, type ReactNode } from "react";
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
    get label() { return t("층 높이"); },
    unit: "mm",
    min: 0.08,
    max: 0.32,
    step: 0.01,
    fallback: "0.2",
  },
  {
    key: "infillDensity",
    get label() { return t("채움 밀도"); },
    unit: "%",
    min: 0,
    max: 100,
    step: 1,
    fallback: "15",
  },
  {
    key: "wallLoops",
    get label() { return t("벽 개수"); },
    get unit() { return t("개"); },
    min: 1,
    max: 10,
    step: 1,
    fallback: "2",
  },
  {
    key: "topLayers",
    get label() { return t("윗면 층 수"); },
    get unit() { return t("층"); },
    min: 0,
    max: 20,
    step: 1,
    fallback: "5",
  },
  {
    key: "bottomLayers",
    get label() { return t("바닥면 층 수"); },
    get unit() { return t("층"); },
    min: 0,
    max: 20,
    step: 1,
    fallback: "3",
  },
  {
    key: "nozzleTemp",
    get label() { return t("노즐 온도"); },
    unit: "°C",
    min: 190,
    max: 240,
    step: 1,
    fallback: "220",
  },
  {
    key: "bedTemp",
    get label() { return t("베드 온도"); },
    unit: "°C",
    min: 40,
    max: 80,
    step: 1,
    fallback: "55",
  },
];

type HintKey = NumberKey | "infillPattern" | "brim" | "supportType" | "ironing";

/** 설정마다 무엇이 바뀌는지 짧게 알려 준다. */
const HINTS: Record<HintKey, string> = {
  get layerHeight() { return t("한 층의 두께예요. 얇을수록 표면이 매끈하지만 오래 걸려요. 0.12 고품질, 0.2 보통, 0.28 빠름."); },
  get infillDensity() { return t("속을 채우는 정도예요. 장식품은 10~15%, 튼튼해야 하면 30% 이상을 써요."); },
  get wallLoops() { return t("바깥 벽을 몇 줄로 쌓을지예요. 한 줄이 약 0.4mm이고, 늘리면 단단해져요."); },
  get topLayers() { return t("윗면을 덮는 층 수예요. 너무 적으면 윗면에 속 채움 무늬가 비쳐요."); },
  get bottomLayers() { return t("바닥을 덮는 층 수예요. 0이면 바닥이 뚫린 채로 출력돼요."); },
  get nozzleTemp() { return t("필라멘트를 녹이는 온도예요. 층이 잘 안 붙으면 올리고, 실이 늘어지면 내려요."); },
  get bedTemp() { return t("바닥판 온도예요. 출력물이 판에서 떨어지거나 모서리가 휘면 올려요."); },
  get infillPattern() { return t("속 채움 모양이에요. 자이로이드·큐빅은 모든 방향으로 튼튼하고, 번개는 가장 빠르지만 속이 거의 비어요."); },
  get brim() { return t("바닥 둘레에 얇은 테두리를 붙여 판에 잘 붙게 해요. 출력 뒤 손으로 떼어 내요."); },
  get supportType() { return t("서포트 사용을 켜야 적용돼요. 트리는 가지처럼 받쳐 떼기 쉽고, 일반은 촘촘해 넓은 면을 잘 받쳐요."); },
  get ironing() { return t("윗면을 노즐로 한 번 더 훑어 매끈하게 만들어요. 시간이 조금 늘어나요."); },
};

/** 입력 칸과 그 아래 설명. 설명은 aria-describedby로 입력 칸에 연결한다. */
function Field({
  hintId,
  hint,
  children,
}: {
  hintId: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      {children}
      <p id={hintId} className="text-[11px] leading-4 text-gray-500">
        {hint}
      </p>
    </div>
  );
}

const INFILL_PATTERNS: [string, string][] = [
  ["grid", t("격자")],
  ["gyroid", t("자이로이드")],
  ["honeycomb", t("벌집")],
  ["cubic", t("큐빅")],
  ["triangles", t("삼각형")],
  ["line", t("직선")],
  ["zig-zag", t("지그재그")],
  ["lightning", t("번개(속을 거의 비움)")],
  ["adaptivecubic", t("적응형 큐빅")],
  ["tri-hexagon", t("삼각-육각")],
  ["concentric", t("동심원")],
  ["3dhoneycomb", t("3D 벌집")],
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
  const id = useId();
  const hintId = (key: HintKey) => `${id}-${key}`;
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-semibold">{t("세부 설정")}</summary>
      <p className="mt-1 text-xs text-gray-500">{t("빈칸은 흐리게 보이는 기본값으로 출력해요. 층을 얇게 하거나 채움·벽을 늘리면 더 오래 걸려요.")}</p>
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3">
        {NUMBER_FIELDS.map((field) => (
          <Field
            key={field.key}
            hintId={hintId(field.key)}
            hint={HINTS[field.key]}
          >
            <label className="flex flex-col gap-1 text-xs text-gray-600">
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
                aria-describedby={hintId(field.key)}
                className={`${inputClass} text-right`}
              />
            </label>
          </Field>
        ))}
        <Field hintId={hintId("infillPattern")} hint={HINTS.infillPattern}>
          <label className="flex flex-col gap-1 text-xs text-gray-600">{t("채움 패턴")}<select
              aria-describedby={hintId("infillPattern")}
              value={draft.infillPattern ?? ""}
              onChange={(event) =>
                set({ infillPattern: event.target.value || undefined })
              }
              className={inputClass}
            >
              <option value="">{t("기본(격자)")}</option>
              {INFILL_PATTERNS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </Field>
        <Field hintId={hintId("brim")} hint={HINTS.brim}>
          <label className="flex flex-col gap-1 text-xs text-gray-600">{t("브림(바닥 테두리)")}<select
              aria-describedby={hintId("brim")}
              value={draft.brim ?? ""}
              onChange={(event) =>
                set({
                  brim: (event.target.value ||
                    undefined) as PrintSettingsDraft["brim"],
                })
              }
              className={inputClass}
            >
              <option value="">{t("기본(자동)")}</option>
              <option value="none">{t("없음")}</option>
              <option value="outer">{t("바깥쪽")}</option>
            </select>
          </label>
        </Field>
        <Field hintId={hintId("supportType")} hint={HINTS.supportType}>
          <label
            className={`flex flex-col gap-1 text-xs ${support ? "text-gray-600" : "text-gray-400"}`}
          >{t("서포트 모양")}<select
              aria-describedby={hintId("supportType")}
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
              <option value="">{t("기본(트리)")}</option>
              <option value="normal">{t("일반(격자)")}</option>
            </select>
          </label>
        </Field>
        <Field hintId={hintId("ironing")} hint={HINTS.ironing}>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              aria-describedby={hintId("ironing")}
              checked={draft.ironing ?? false}
              onChange={(event) => set({ ironing: event.target.checked })}
            />{t("윗면 다림질(매끈하게)")}</label>
        </Field>
      </div>
    </details>
  );
}
