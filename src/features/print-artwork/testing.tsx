"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { PrintSimulation, SimulationContext, SimulationModel, SimulationPrinterList } from "./model/print-simulation";
import { PrintSimulationDialog } from "./ui/print-simulation-dialog";

export { createPrintSimulation } from "./model/print-simulation";

interface ModelContext {
  sessionId: string;
  model: SimulationModel;
}

interface PrintSimulationControlsProps extends ModelContext {
  getCurrent: () => ModelContext | null;
  preview: ReactNode;
  printers: SimulationPrinterList;
  simulation: PrintSimulation;
}

export function PrintSimulationControls({ sessionId, model, getCurrent, preview, printers, simulation }: PrintSimulationControlsProps) {
  const [open, setOpen] = useState(false);
  const committedPrinters = useRef<SimulationPrinterList | null>(null);
  useLayoutEffect(() => {
    committedPrinters.current = printers;
    return () => { committedPrinters.current = null; };
  }, [printers]);
  return (
    <>
      <button type="button" className="rounded-lg border px-3 py-2"
        onClick={() => setOpen(true)}>출력 시뮬레이션</button>
      {open && (
        <PrintSimulationDialog
          simulation={simulation}
          context={{ sessionId, model, printers }}
          getCurrent={(): SimulationContext => {
            const current = getCurrent();
            const latest = committedPrinters.current;
            return current && latest
              ? { ...current, printers: latest }
              : { sessionId: null, model: null, printers: { status: "error" } };
          }}
          onClose={() => setOpen(false)}
          preview={preview}
        />
      )}
    </>
  );
}
