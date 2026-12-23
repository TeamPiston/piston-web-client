import { createContext } from "react";
import type { LoginCredentials } from "./api-session";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  userId?: string;
  createdAt?: string;
}

/** 저장된 로그인은 남아 있지만 지금은 확인하지 못한 이유. */
export type RestoreFailure = "rate-limited" | "network" | "server";

export interface SessionContextValue {
  isLoggedIn: boolean;
  isRestoring: boolean;
  restoreFailure: RestoreFailure | null;
  retryRestore: () => void;
  user: UserProfile | null;
  apiSessionId: string | null;
  login: (user: UserProfile) => void;
  loginWithCredentials: (credentials: LoginCredentials, signal?: AbortSignal) => Promise<boolean>;
  logout: () => void;
  prepareLocalSignOut: () => (onSignedOut: () => void) => Promise<void>;
}

export const SessionContext = createContext<SessionContextValue | null>(null);
