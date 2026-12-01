import axios from "axios";
import { createSingleFlight } from "@/shared/lib/auth/single-flight";
import { notifySessionChanged, renewalKey, sessionKey, withSessionLock } from "@/shared/lib/auth/session";

export const API_PATH = "/api/proxy/api/v1";
export const sessionTransport = axios.create({ baseURL: API_PATH, withCredentials: true, timeout: 15_000 });
const flight = createSingleFlight<void>();
let failed: { session: string; renewal: string; until: number; error: unknown } | undefined;
let ended = false;

export function pendingRefresh() { return flight.current(); }
export function resetRefreshFailure() { failed = undefined; ended = false; }
export function markSessionEnded() { failed = undefined; ended = true; }
export function isSessionEnded() { return ended && !sessionKey(); }

export function refreshSession(expectedSession = sessionKey(), expectedRenewal = renewalKey()): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser session required"));
  if (isSessionEnded()) return Promise.reject(new axios.CanceledError("Session terminée"));
  return flight.run(() => withSessionLock(async () => {
    if (sessionKey() !== expectedSession) throw new axios.CanceledError("Session modifiée");
    if (renewalKey() !== expectedRenewal) return;
    if (failed?.session === expectedSession && failed.renewal === expectedRenewal && failed.until > Date.now()) throw failed.error;
    try {
      await sessionTransport.post("/auth/refresh", {});
      failed = undefined;
      if (!expectedSession && sessionKey()) notifySessionChanged();
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined;
      if (status === 409 || (status === 401 && !navigator.locks)) {
        for (let attempt = 0; attempt < 8; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 75));
          if (sessionKey() !== expectedSession) throw new axios.CanceledError("Session modifiée");
          if (renewalKey() !== expectedRenewal) return;
        }
      }
      failed = { session: expectedSession, renewal: expectedRenewal, until: Date.now() + 3_000, error };
      if (status === 401 && navigator.locks && sessionKey() === expectedSession && renewalKey() === expectedRenewal) {
        try { await sessionTransport.post("/auth/logout", {}); } catch { /* Session may already have been revoked. */ }
        if (!sessionKey()) {
          markSessionEnded();
          notifySessionChanged();
        }
      }
      throw error;
    }
  }));
}
