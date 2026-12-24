"use client";

import { t } from "@/shared/i18n";
import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNativeDialog } from "@/shared/ui";
import type { PrintSimulation, SimulationContext, SimulationModel, SimulationPrinter } from "../model/print-simulation";

interface PrintSimulationDialogProps {
  simulation: PrintSimulation;
  context: SimulationContext & { sessionId: string; model: SimulationModel };
  getCurrent: () => SimulationContext;
  onClose: () => void;
  preview: ReactNode;
}

const feedback = {
  idle: "",
  get pending() { return t("시뮬레이션 응답을 확인 중이에요."); },
  get accepted() { return t("시뮬레이션 확인이 완료됐어요."); },
  get rejected() { return t("시뮬레이션 요청이 거절됐어요. 선택을 확인하고 다시 확인할 수 있어요."); },
  get uncertain() { return t("시뮬레이션 접수 여부를 확인하지 못했어요. 같은 세션에서 다시 보내지 않아요."); },
};

export function PrintSimulationDialog({ simulation, context, getCurrent, onClose, preview }: PrintSimulationDialogProps) {
  const [printer, setPrinter] = useState<SimulationPrinter | null>(null);
  const [selectionError, setSelectionError] = useState(false);
  const title = useId();
  const description = useId();
  const closeButton = useRef<HTMLButtonElement>(null);
  const { dialogRef, onCancel } = useNativeDialog({ onClose, initialFocusRef: closeButton });
  const selection = { sessionId: context.sessionId, model: context.model, printer };
  const status = useSyncExternalStore(simulation.subscribe, () => simulation.getStatus(selection), () => "idle" as const);
  const valid = simulation.validate(selection, context);
  const printers = context.printers.status === "ready" ? context.printers.printers : [];
  if (printer && !printers.some(({ id, name }) => id === printer.id && name === printer.name)) {
    setPrinter(null);
    setSelectionError(true);
  }

  return (
    <dialog ref={dialogRef} onCancel={onCancel} aria-labelledby={title} aria-describedby={description}
      className="m-auto max-h-[90dvh] w-[min(92vw,32rem)] overflow-auto rounded-2xl bg-white p-6 backdrop:bg-black/40">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!event.currentTarget.isConnected || !dialogRef.current?.open) return;
        if (!simulation.validate(selection, getCurrent())) {
          setSelectionError(true);
          return;
        }
        void simulation.submit(selection, getCurrent);
      }}>
        <h2 id={title} className="text-lg font-bold">{t("출력 시뮬레이션 확인")}</h2>
        <p id={description} className="mt-2 text-sm text-gray-600">{t("테스트용 시뮬레이션이며 프린터에 연결되지 않아요.")}</p>
        <p className="mt-4 font-semibold">{context.model.name}</p>
        <div className="my-3 h-52">{preview}</div>
        <label className="block text-sm">{t("등록 프린터")}<select className="mt-1 w-full rounded-lg border border-gray-300 p-2" value={valid ? printer?.id ?? "" : ""}
            disabled={printers.length === 0 || status === "pending" || status === "uncertain"}
            onChange={(event) => {
              setPrinter(printers.find(({ id }) => id === event.target.value) ?? null);
              setSelectionError(false);
            }}>
            <option value="">{t("프린터 선택")}</option>
            {printers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <p className="mt-2 text-xs text-gray-600">{t("목록은 시뮬레이션용이며 장비 가용성을 나타내지 않아요.")}</p>
        {(selectionError || (printer && !valid) || context.printers.status === "error") && (
          <p role="alert" className="mt-2 text-sm text-red-700">{t("현재 모델 또는 프린터를 확인할 수 없어요. 목록과 선택을 다시 확인해 주세요.")}</p>
        )}
        {context.printers.status === "loading" && <p role="status">{t("프린터 목록을 확인 중이에요.")}</p>}
        {context.printers.status === "ready" && printers.length === 0 && <p role="status">{t("등록된 프린터가 없어요.")}</p>}
        <p role="status" className="mt-2 text-sm">{feedback[status]}</p>
        <div className="mt-4 flex justify-end gap-3">
          <button ref={closeButton} type="button" onClick={onClose} className="rounded-lg border px-3 py-2">{t("닫기")}</button>
          <button type="submit" disabled={!valid || (status !== "idle" && status !== "rejected")}
            className="rounded-lg bg-[#5a7bff] px-3 py-2 font-semibold text-white disabled:opacity-50">{t("시뮬레이션 확인")}</button>
        </div>
      </form>
    </dialog>
  );
}
