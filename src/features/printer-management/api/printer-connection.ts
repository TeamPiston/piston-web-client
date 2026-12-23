import { requestPrinter } from "@/entities/printer";
import type { AuthSnapshot } from "@/shared/api/auth";
import type { CreatePrinterPayload } from "../model/registered-printer-draft";

export type PrinterConnection = "connected" | "attention" | "disconnected";

// The server reports "online" for any answer, even one it could not read as a printer state.
const UNCONFIRMED_STATE = /unknown|offline|error|shutdown|startup|attention/i;

function decodePrinterConnection(value: unknown): PrinterConnection {
  if (!value || typeof value !== "object" ||
    !("status" in value) || (value.status !== "online" && value.status !== "offline") ||
    !("state" in value) || typeof value.state !== "string") {
    throw new Error("Invalid printer connection response");
  }
  if (value.status === "offline") return "disconnected";
  return !value.state.trim() || UNCONFIRMED_STATE.test(value.state) ? "attention" : "connected";
}

/** Checks the entered settings through the server without saving them. */
export function checkPrinterConnection(payload: CreatePrinterPayload, authSnapshot: AuthSnapshot, signal: AbortSignal) {
  return requestPrinter("/printer/test", {
    authSnapshot, signal, method: "POST", body: payload,
    decode(data, status) {
      if (status !== 200) throw new Error("Unexpected status");
      return decodePrinterConnection(data);
    },
  });
}
