export interface SimulationPrinter {
  id: string;
  name: string;
}

export type SimulationPrinterList =
  | { status: "loading" | "error" }
  | { status: "ready"; printers: readonly SimulationPrinter[] };

export interface SimulationModel {
  id: string;
  name: string;
  status: "SUCCEEDED";
}

interface SimulationSelection {
  sessionId: string;
  model: SimulationModel;
  printer: SimulationPrinter | null;
}

export interface SimulationContext {
  sessionId: string | null;
  model: SimulationModel | null;
  printers: SimulationPrinterList;
}

type SimulationStatus = "idle" | "pending" | "accepted" | "rejected" | "uncertain";
type FakePrintTransport = (request: { artworkName: string; meshyTaskId: string; printerId: string }) => Promise<unknown>;

function validate(selection: SimulationSelection, current: SimulationContext) {
  const { printer, model, sessionId } = selection;
  return Boolean(sessionId && current.sessionId === sessionId &&
    model.status === "SUCCEEDED" && current.model?.status === "SUCCEEDED" &&
    /^[A-Za-z0-9-]{1,64}$/.test(model.id) && model.name.trim() && model.name.length <= 255 &&
    current.model.id === model.id && current.model.name === model.name &&
    printer && /^[1-9][0-9]*$/.test(printer.id) && printer.name.trim() &&
    current.printers.status === "ready" &&
    current.printers.printers.filter(({ id }) => id === printer.id).length === 1 &&
    current.printers.printers.some(({ id, name }) => id === printer.id && name === printer.name));
}

/** The test harness owns this controller across dialog and page remounts. */
export function createPrintSimulation(fakeTransport: FakePrintTransport) {
  const results = new Map<string, SimulationStatus>();
  const uncertainSessions = new Set<string>();
  const listeners = new Set<() => void>();
  const pendingSessions = new Set<string>();
  const key = ({ sessionId, model, printer }: SimulationSelection) =>
    JSON.stringify([sessionId, model.id, printer?.id]);

  const getStatus = (selection: SimulationSelection): SimulationStatus => {
    const result = results.get(key(selection));
    if (result === "accepted" || result === "uncertain") return result;
    if (uncertainSessions.has(selection.sessionId)) return "uncertain";
    return pendingSessions.has(selection.sessionId) ? "pending" : result ?? "idle";
  };
  const notify = () => listeners.forEach((listener) => listener());

  return {
    validate,
    getStatus,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async submit(selection: SimulationSelection, getCurrent: () => SimulationContext) {
      const status = getStatus(selection);
      const printer = selection.printer;
      if (!printer || (status !== "idle" && status !== "rejected") ||
        !validate(selection, getCurrent())) return;

      const { sessionId, model } = selection;
      const selectionKey = key(selection);
      pendingSessions.add(sessionId);
      notify();
      let outcome: SimulationStatus = "uncertain";
      try {
        const reply = await fakeTransport({
          artworkName: model.name,
          meshyTaskId: model.id,
          printerId: printer.id,
        });
        if (reply && typeof reply === "object" && "status" in reply &&
          (reply.status === "accepted" || reply.status === "rejected")) outcome = reply.status;
      } catch {
        // Keep the intent blocked when the test cannot establish whether it was accepted.
      } finally {
        if (outcome === "uncertain") uncertainSessions.add(sessionId);
        results.set(selectionKey, outcome);
        pendingSessions.delete(sessionId);
        notify();
      }
    },
  };
}

export type PrintSimulation = ReturnType<typeof createPrintSimulation>;
