import { api } from "@/shared/lib/http/api";
import axios from "axios";
import { notifySessionChanged, sessionKey, withSessionLock } from "@/shared/lib/auth/session";
import { isSessionEnded, markSessionEnded, refreshSession, resetRefreshFailure, sessionTransport } from "@/shared/lib/http/refresh";
import type { HospitalLoginPayload } from "../types/auth.types";

export const authService = {
  async login(payload: HospitalLoginPayload) {
    return withSessionLock(async () => {
      const res = await sessionTransport.post("/auth/login", payload);
      resetRefreshFailure();
      notifySessionChanged();
      return res.data;
    });
  },
  refreshToken: () => refreshSession(),
  async logout(): Promise<void> {
    return withSessionLock(async () => {
      const previous = sessionKey();
      try { await sessionTransport.post("/auth/logout", {}); }
      finally {
        if (!sessionKey() || sessionKey() !== previous) {
          markSessionEnded();
          notifySessionChanged();
        }
      }
    });
  },
  async me(signal?: AbortSignal): Promise<any> {
    if (isSessionEnded()) return null;
    try {
      const res = await api.get("/auth/me", { signal });
      return res.data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) return null;
      throw error;
    }
  },
  async updateProfile(payload: { email?: string; firstName?: string; lastName?: string; phone?: string; department?: string }): Promise<any> {
    const res = await api.patch("/auth/me", payload);
    return res.data;
  },
  async changePassword(payload: { currentPassword: string; newPassword: string }): Promise<{ changed: boolean }> {
    return withSessionLock(async () => {
      const res = await api.post("/auth/change-password", payload, { doclynEndsSession: true, skipRefresh: true });
      markSessionEnded();
      notifySessionChanged();
      return res.data;
    });
  },
  async register(_payload?: any): Promise<never> { throw new Error("La création des comptes se fait par Administration > Utilisateurs."); },
  async forgotPassword(_payload?: any): Promise<{ message: string }> { return { message: "Réinitialisation à connecter au service mail hôpital." }; },
  async sendOtp(_payload?: any): Promise<{ message: string }> { return { message: "OTP non activé." }; },
  async verifyOtp(_payload?: any): Promise<any> { return { verified: false }; },
  async resetPassword(_payload?: any): Promise<{ message: string }> { return { message: "Réinitialisation à connecter." }; },
  async resendSms(_payload?: any): Promise<{ message: string }> { return { message: "SMS non activé." }; },
};
