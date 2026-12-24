"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPrintTask, estimatePrint, formatPrintDuration, type PrintEstimate } from "@/entities/print";
import { ApiError } from "@/shared/api";
import { useNativeDialog } from "@/shared/ui";
import { getBoxSlots, type BoxSlot } from "../api/box";
import { getColorPreview, type ColorPreview } from "../api/color-preview";
import { PrintSettingsFields, toPrintSettings, type PrintSettingsDraft } from "./print-settings-fields";

interface ModelContext {
  sessionId: string;
  model: { id: string; name: string; status: "SUCCEEDED"; colored?: boolean };
}

interface PrintModelButtonProps extends ModelContext {
  getCurrent: () => ModelContext | null;
  preview: ReactNode;
  /** 컬러 출력 미리보기. 삼각형별 색으로 칠한 모델을 그린다. */
  renderColorPreview?: (paint: { labels: Uint8Array; colors: string[] }) => ReactNode;
  /** model.id가 내 Meshy 작업 id(meshy)인지 Feed 작품 id(artwork)인지. 기본 meshy. */
  source?: "meshy" | "artwork";
}

/** uncertain은 서버가 출력을 시작했을 수도 있는 상태라, 중복 출력을 막기 위해 다시 보내지 않는다. */
type PrintRequestState = "idle" | "pending" | "accepted" | "failed" | "uncertain";
/** 예상 시간 계산 상태. key는 계산할 때의 설정이라, 설정이 바뀌면 이전 결과를 보여주지 않는다. */
type EstimateState =
  | { status: "idle" }
  | { status: "loading"; key: string }
  | ({ key: string } & Exclude<PrintEstimate, { status: "pending" }>);
type ColorMode = "single" | "multi";
type BoxState = { status: "loading" | "error" } | { status: "ready"; slots: BoxSlot[] };
type PreviewState =
  | { status: "idle" | "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; preview: ColorPreview; paint: { labels: Uint8Array; colors: string[] }; shares: number[] };

/** 출력에 쓸 수 있는 칸: 필라멘트가 꽂힌 PLA. 서버도 같은 기준으로 고른다(컬러·단색 공통). */
const usableForColor = (slot: BoxSlot) => slot.inserted && slot.material === "PLA";

const MIN_SIZE_MM = 20;
const MAX_SIZE_MM = 340;
const DEFAULT_SIZE_MM = 80;

const UNCERTAIN_MESSAGE =
  "출력이 시작됐는지 확인하지 못했어요. 중복 출력을 막기 위해 다시 보내지 않았어요. 마이페이지에서 현재 출력 상태를 먼저 확인해 주세요.";

/** MIN_SIZE_MM~MAX_SIZE_MM 사이의 정수만 받는다. 아니면 null. */
function parseSizeMm(text: string) {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text);
  return value >= MIN_SIZE_MM && value <= MAX_SIZE_MM ? value : null;
}

/** 생성된 Meshy 모델을 서버 기본 프린터로 실제 출력한다. */
export function PrintModelButton({
  model,
  getCurrent,
  preview,
  renderColorPreview,
  source = "meshy",
}: PrintModelButtonProps) {
  const target = source === "artwork" ? { artworkId: model.id } : { meshyTaskId: model.id };
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PrintRequestState>("idle");
  const [error, setError] = useState("");
  const [colorMode, setColorMode] = useState<ColorMode>("single");
  const [chosenSlot, setChosenSlot] = useState<number | null>(null);
  const [sizeText, setSizeText] = useState(String(DEFAULT_SIZE_MM));
  const [support, setSupport] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<PrintSettingsDraft>({});
  const [vividColors, setVividColors] = useState(false);
  const [box, setBox] = useState<BoxState>({ status: "loading" });
  const [colorPreview, setColorPreview] = useState<PreviewState>({ status: "idle" });
  const [estimate, setEstimate] = useState<EstimateState>({ status: "idle" });
  const estimating = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const title = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = () => {
    if (submitting.current) return;
    estimating.current?.abort();
    // 멈춘 계산은 결과가 오지 않으므로, 다시 열었을 때 새로 계산할 수 있게 되돌린다.
    setEstimate((current) => current.status === "loading" ? { status: "idle" } : current);
    setOpen(false);
  };
  const { dialogRef, onCancel } = useNativeDialog({
    isOpen: open,
    onClose: close,
    initialFocusRef: closeButton,
  });

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    getBoxSlots(controller.signal)
      .then((slots) => setBox({ status: "ready", slots }))
      .catch(() => {
        if (!controller.signal.aborted) setBox({ status: "error" });
      });
    return () => controller.abort();
  }, [open]);

  const colorSlots = box.status === "ready" ? box.slots.filter(usableForColor) : [];
  const canPrintInColor = Boolean(model.colored) && colorSlots.length >= 2;
  const mode: ColorMode = canPrintInColor ? colorMode : "single";
  // 단색은 꽂힌 PLA 칸 중 하나로 출력한다. 고른 칸이 없거나 사라졌으면 첫 번째 칸을 쓴다.
  const singleSlot = colorSlots.find(({ slot }) => slot === chosenSlot) ?? colorSlots[0];
  const noSingleSlot = box.status === "ready" && colorSlots.length === 0;
  const sizeMm = parseSizeMm(sizeText);
  const draftSettings = toPrintSettings(settingsDraft);
  const settings = draftSettings && mode === "multi" && vividColors
    ? { ...draftSettings, vividColors: true }
    : draftSettings;
  const canSubmit = sizeMm !== null && settings !== null && box.status !== "loading" && !(mode === "single" && noSingleSlot);

  // 예상 시간은 실제 출력과 같은 설정으로 계산한다. 설정이 바뀌면 다시 계산해야 한다.
  const estimateTarget = sizeMm !== null && settings !== null
    ? { ...target, colorMode: mode, sizeMm, ...(support ? { support: true } : {}), settings }
    : null;
  const estimateKey = JSON.stringify(estimateTarget);
  const shownEstimate = estimate.status !== "idle" && estimate.key === estimateKey ? estimate : null;

  async function runEstimate() {
    if (!estimateTarget || estimate.status === "loading") return;
    estimating.current?.abort();
    const controller = new AbortController();
    estimating.current = controller;
    const key = estimateKey;
    setEstimate({ status: "loading", key });
    try {
      const result = await estimatePrint(estimateTarget, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setEstimate({ key, ...result });
    } catch (cause) {
      if (controller.signal.aborted) return;
      setEstimate({ key, status: "failed", message: serverMessage(cause) ?? "예상 시간을 계산하지 못했어요." });
    }
  }

  // 컬러를 고르면 서버가 실제 출력과 똑같이 칠한 결과를 받아 미리 보여준다.
  useEffect(() => {
    if (!open || mode !== "multi" || colorPreview.status !== "loading") return;
    const controller = new AbortController();
    getColorPreview(
      source === "artwork" ? { artworkId: model.id } : { meshyTaskId: model.id },
      controller.signal,
      vividColors,
    )
      .then((result) => {
        const counts = result.palette.map(() => 0);
        result.labels.forEach((label) => { counts[label] = (counts[label] ?? 0) + 1; });
        setColorPreview({
          status: "ready",
          preview: result,
          paint: { labels: result.labels, colors: result.palette.map(({ color }) => color) },
          shares: counts.map((count) => Math.round((count / Math.max(1, result.labels.length)) * 100)),
        });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setColorPreview({
          status: "error",
          message: serverMessage(cause) ?? "컬러 미리보기를 만들지 못했어요.",
        });
      });
    return () => controller.abort();
  }, [open, mode, colorPreview.status, model.id, source, vividColors]);

  async function submit() {
    // 다이얼로그를 연 뒤 다른 모델로 바뀌었으면 보내지 않는다.
    if (submitting.current || state === "uncertain" || !canSubmit || sizeMm === null || settings === null || getCurrent()?.model.id !== model.id) return;
    submitting.current = true;
    setState("pending");
    setError("");
    try {
      await createPrintTask(model.name, undefined, {
        ...target,
        colorMode: mode,
        ...(mode === "single" && singleSlot ? { slot: singleSlot.slot } : {}),
        sizeMm,
        ...(support ? { support: true } : {}),
        settings,
      });
      setState("accepted");
    } catch (cause) {
      if (!isRejected(cause)) {
        setState("uncertain");
        setError(UNCERTAIN_MESSAGE);
        return;
      }
      setState("failed");
      // 400·503처럼 서버가 보낸 문구가 있으면 그대로 보여준다.
      setError(
        serverMessage(cause) ?? (cause instanceof Error ? cause.message : "출력 요청에 실패했어요."),
      );
    } finally {
      submitting.current = false;
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          // 열 때마다 Box 상태를 새로 읽는다.
          setBox({ status: "loading" });
          setColorPreview({ status: "idle" });
          setOpen(true);
        }}
        className="h-12 w-full rounded-lg bg-[#5a7bff] text-sm font-semibold text-white transition-colors hover:bg-[#4a6ee5] disabled:cursor-not-allowed disabled:bg-gray-300"
        disabled={state === "accepted"}
      >
        {state === "accepted" ? "출력 요청됨" : "출력하기"}
      </button>
      {open && (
        <dialog
          ref={dialogRef}
          onCancel={onCancel}
          aria-labelledby={title}
          className="m-auto max-h-[90dvh] w-[min(92vw,32rem)] flex-col overflow-hidden rounded-2xl bg-white p-6 backdrop:bg-black/40 open:flex"
        >
          <h2 id={title} className="shrink-0 text-lg font-bold">
            이 모델을 출력할까요?
          </h2>
          {/* 낮은 화면에서는 본문만 스크롤하고 아래 버튼은 항상 보이게 한다. */}
          <div className="-mx-6 mt-2 min-h-0 overflow-y-auto px-6">
            <p className="text-sm text-gray-600">
              학교 3D 프린터에서 바로 출력이 시작돼요. 베드가 비어 있는지 확인해
              주세요.
            </p>
            <p className="mt-4 font-semibold">{model.name}</p>
            <div className="my-3 h-52">
              {mode === "multi" && colorPreview.status === "ready" && renderColorPreview
                ? renderColorPreview(colorPreview.paint)
                : preview}
            </div>
            {mode === "multi" && (
              <div className="text-xs text-gray-600" aria-live="polite">
                {colorPreview.status === "loading" && <p role="status">출력될 색으로 칠하는 중이에요. 잠시만 기다려 주세요.</p>}
                {colorPreview.status === "error" && <p role="alert" className="text-red-700">{colorPreview.message}</p>}
                {colorPreview.status === "ready" && (
                  <>
                    <p>위 미리보기는 실제로 출력될 색이에요. Box에 없는 색은 가장 가까운 색으로 바뀌어요.</p>
                    <ul className="mt-1 flex flex-wrap gap-3" aria-label="색별 비율">
                      {colorPreview.preview.palette.map(({ slot, color }, index) => (
                        <li key={slot} className="inline-flex items-center gap-1">
                          <span className="h-3 w-3 rounded-full border border-gray-300" style={{ backgroundColor: color }} aria-hidden="true" />
                          {slot + 1}번 {colorPreview.shares[index]}%
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
            <fieldset className="mt-4" disabled={state === "pending" || state === "accepted"}>
              <legend className="text-sm font-semibold">출력 색</legend>
              <label className={`mt-2 flex items-center gap-2 text-sm ${noSingleSlot ? "text-gray-400" : ""}`}>
                <input type="radio" name="color-mode" checked={mode === "single"} disabled={noSingleSlot}
                  onChange={() => setColorMode("single")} />
                {singleSlot ? `단색 (Box ${singleSlot.slot + 1}번 칸)` : "단색"}
                {singleSlot && <SlotChip slot={singleSlot} />}
              </label>
              {mode === "single" && colorSlots.length > 0 && (
                <ul className="mt-2 ml-6 flex flex-wrap gap-3" aria-label="단색으로 출력할 Box 칸">
                  {colorSlots.map((slot) => (
                    <li key={slot.slot}>
                      <label className="inline-flex items-center gap-1 text-sm">
                        <input type="radio" name="single-slot" checked={singleSlot?.slot === slot.slot}
                          onChange={() => setChosenSlot(slot.slot)} />
                        <SlotChip slot={slot} showLabel />
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              <label className={`mt-2 flex items-center gap-2 text-sm ${canPrintInColor ? "" : "text-gray-400"}`}>
                <input type="radio" name="color-mode" checked={mode === "multi"} disabled={!canPrintInColor}
                  onChange={() => {
                    setColorMode("multi");
                    if (colorPreview.status !== "ready") setColorPreview({ status: "loading" });
                  }} />
                컬러 (모델 색을 Box 색에 맞춰 출력)
              </label>
              {mode === "multi" && (
                <div className="mt-2 ml-6">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={vividColors}
                      aria-describedby={`${title}-vivid`}
                      onChange={(event) => {
                        setVividColors(event.target.checked);
                        setColorPreview({ status: "loading" });
                      }}
                    />
                    색 또렷하게
                  </label>
                  <p id={`${title}-vivid`} className="mt-1 text-[11px] leading-4 text-gray-500">
                    탁한 색도 비슷한 계열의 Box 색으로 칠해요. 어두운 남색은 파랑이 되지만, 갈색이 빨강으로 바뀔 수 있어요. 위 미리보기로 확인하세요.
                  </p>
                </div>
              )}
              {box.status === "ready" && box.slots.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-2" aria-label="프린터 Box 필라멘트">
                  {box.slots.map((slot) => (
                    <li key={slot.slot} className={usableForColor(slot) ? "" : "opacity-40"}>
                      <SlotChip slot={slot} showLabel />
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-gray-500">
                {box.status === "loading" && "프린터 Box 상태를 확인하고 있어요."}
                {box.status === "error" && "프린터 Box 상태를 확인하지 못해 단색으로만 출력할 수 있어요."}
                {noSingleSlot && "꽂힌 PLA 칸이 없습니다. 프린터 Box에 PLA 필라멘트를 꽂은 뒤 다시 열어 주세요."}
                {box.status === "ready" && !model.colored && "이 모델은 색 정보가 없어 단색으로만 출력할 수 있어요."}
                {box.status === "ready" && model.colored && colorSlots.length < 2 &&
                  "컬러로 출력하려면 Box에 PLA 필라멘트가 2개 이상 꽂혀 있어야 해요."}
                {mode === "multi" &&
                  "Box에 꽂힌 PLA 색 중 가장 가까운 색으로 칠해요. 층마다 색을 바꿔 수십 시간이 걸릴 수 있어요. 층 높이 0.2 이상 권장"}
              </p>
            </fieldset>
            <fieldset className="mt-4" disabled={state === "pending" || state === "accepted"}>
              <legend className="text-sm font-semibold">크기와 서포트</legend>
              <label className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                출력 크기
                <input
                  type="number"
                  inputMode="numeric"
                  min={MIN_SIZE_MM}
                  max={MAX_SIZE_MM}
                  step={1}
                  value={sizeText}
                  onChange={(event) => setSizeText(event.target.value)}
                  aria-invalid={sizeMm === null}
                  aria-describedby={`${title}-size-guide ${title}-size`}
                  className="h-9 w-24 rounded-lg border border-gray-300 px-2 text-right"
                />
                mm
              </label>
              <div id={`${title}-size-guide`} className="mt-1 text-xs text-gray-500">
                <p>가로·세로·높이 중 가장 긴 쪽, 나머지는 비율대로</p>
                <p>크게 할수록 시간과 필라멘트가 크기의 세제곱으로 늘어요.</p>
              </div>
              <p id={`${title}-size`} className={`mt-1 text-xs ${sizeMm === null ? "text-red-700" : "text-gray-500"}`}
                role={sizeMm === null ? "alert" : undefined}>
                {MIN_SIZE_MM}~{MAX_SIZE_MM}mm 사이의 정수로 입력해 주세요. 기본값은 {DEFAULT_SIZE_MM}mm예요.
              </p>
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={support} onChange={(event) => setSupport(event.target.checked)} />
                서포트 사용
              </label>
              <p className="mt-1 text-xs text-gray-500">
                체크하면 자동 서포트를 넣습니다(모양은 세부 설정에서 고를 수 있어요). 날개·팔처럼 공중에 뜬 부분이 있는 모델에 권장합니다.
              </p>
            </fieldset>
            <fieldset disabled={state === "pending" || state === "accepted"}>
              <PrintSettingsFields draft={settingsDraft} support={support} onChange={setSettingsDraft} />
              {settings === null && (
                <p role="alert" className="mt-2 text-xs text-red-700">
                  세부 설정에 범위를 벗어난 값이 있어요. 빨간 칸을 고치거나 비워 주세요.
                </p>
              )}
            </fieldset>
            <section className="mt-4 rounded-lg bg-gray-50 p-3" aria-labelledby={`${title}-estimate`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`${title}-estimate`} className="text-sm font-semibold">예상 출력 시간</h3>
                <button
                  type="button"
                  onClick={() => void runEstimate()}
                  disabled={!estimateTarget || estimate.status === "loading" || state === "pending" || state === "accepted"}
                  className="rounded-lg border border-[#5a7bff] bg-white px-3 py-1.5 text-sm font-semibold text-[#5a7bff] disabled:opacity-50"
                >
                  {estimate.status === "loading" ? "계산 중..." : shownEstimate ? "다시 계산" : "계산하기"}
                </button>
              </div>
              <div className="mt-2 text-xs text-gray-600" aria-live="polite">
                {!shownEstimate && (
                  <p>
                    {estimate.status === "idle"
                      ? "지금 설정으로 실제로 슬라이싱해서 시간과 필라멘트 양을 계산해요. 1~3분쯤 걸리고, 컬러는 더 걸릴 수 있어요."
                      : "설정이 바뀌었어요. 다시 계산해 주세요."}
                  </p>
                )}
                {shownEstimate?.status === "loading" && <p role="status">계산 중이에요. 창을 닫으면 계산을 멈춰요.</p>}
                {shownEstimate?.status === "done" && (
                  <p role="status" className="text-sm text-gray-900">
                    <strong>
                      {shownEstimate.estimatedSeconds !== null ? `약 ${formatPrintDuration(shownEstimate.estimatedSeconds)}` : "시간을 읽지 못했어요"}
                    </strong>
                    {shownEstimate.filamentGrams !== null && ` · 필라멘트 약 ${Math.round(shownEstimate.filamentGrams)}g`}
                    {mode === "multi" && <span className="block text-xs text-gray-500">색을 바꿀 때 버리는 필라멘트도 포함한 양이에요.</span>}
                  </p>
                )}
                {shownEstimate?.status === "failed" && <p role="alert" className="text-red-700">{shownEstimate.message}</p>}
              </div>
            </section>
          </div>
          <div className="mt-4 shrink-0">
            {state === "pending" && (
              <p role="status" className="mb-3 text-sm">
                출력 요청을 보내는 중이에요.
              </p>
            )}
            {state === "accepted" && (
              <p role="status" className="mb-3 text-sm text-green-700">
                출력 요청이 접수됐어요. 마이페이지에서 진행 상황을 볼 수 있어요.
              </p>
            )}
            {(state === "failed" || state === "uncertain") && (
              <p role="alert" className="mb-3 text-sm text-red-700">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button
                ref={closeButton}
                type="button"
                onClick={close}
                disabled={state === "pending"}
                className="rounded-lg border px-3 py-2"
              >
                닫기
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={state === "pending" || state === "accepted" || state === "uncertain" || !canSubmit}
                className="rounded-lg bg-[#5a7bff] px-3 py-2 font-semibold text-white disabled:opacity-50"
              >
                출력하기
              </button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

function SlotChip({ slot, showLabel = false }: { slot: BoxSlot; showLabel?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-gray-600">
      <span className="h-4 w-4 rounded-full border border-gray-300" style={{ backgroundColor: slot.color }} aria-hidden="true" />
      {showLabel && `${slot.slot + 1}번 ${slot.material}${slot.inserted ? "" : " (비어 있음)"}`}
    </span>
  );
}

/** 출력 작업이 만들어지지 않은 것이 확실한 실패인지. 4xx(전송 전 인증 차단 포함)와 서버가 이유를 밝힌 503만 해당한다. */
function isRejected(cause: unknown) {
  if (!(cause instanceof ApiError) || cause.kind !== "http") return false;
  return cause.status < 500 || (cause.status === 503 && Boolean(serverMessage(cause)?.trim()));
}

/** 서버가 보낸 오류 문구(예: Box에 PLA가 부족함)를 그대로 보여준다. */
function serverMessage(cause: unknown) {
  if (!(cause instanceof ApiError) || typeof cause.data !== "object" || cause.data === null) return null;
  const { message } = cause.data as { message?: unknown };
  return typeof message === "string" ? message : null;
}
