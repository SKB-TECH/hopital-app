import axios from "axios";
import { renewalKey, sessionKey } from "@/shared/lib/auth/session";
import { API_PATH, pendingRefresh, refreshSession } from "./refresh";

declare module "axios" {
  interface AxiosRequestConfig {
    skipAuth?: boolean;
    doclynSession?: string;
    doclynRenewal?: string;
    doclynRetried?: boolean;
    doclynEndsSession?: boolean;
    skipRefresh?: boolean;
  }
}

export function createApiClient(baseURL: string) {
  const client = axios.create({ baseURL, withCredentials: true, allowAbsoluteUrls: false });

  client.interceptors.request.use(async (config) => {
    if (/^\/?auth\/(login|refresh|logout|revoke)(?:[/?]|$)/i.test(config.url ?? "")) config.skipAuth = true;
    if (config.skipAuth || typeof window === "undefined") return config;
    const identity = sessionKey();
    const renewing = config.doclynEndsSession ? undefined : pendingRefresh();
    await renewing;
    if (sessionKey() !== identity && (identity || !renewing)) throw new axios.CanceledError("Session modifiée");
    config.doclynSession = sessionKey();
    config.doclynRenewal = renewalKey();
    return config;
  });

  client.interceptors.response.use((response) => {
    const current = sessionKey();
    if (response.config.doclynSession !== undefined && response.config.doclynSession !== current && !(response.config.doclynEndsSession && !current)) {
      throw new axios.CanceledError("Réponse d’une ancienne session");
    }
    return response;
  }, async (error: unknown) => {
    if (!axios.isAxiosError(error) || error.response?.status !== 401) throw error;
    const config = error.config;
    if (!config || config.skipAuth || config.skipRefresh || config.doclynRetried || config.signal?.aborted || config.doclynSession === undefined) throw error;
    const failedSession = config.doclynSession;
    if (failedSession !== sessionKey()) throw new axios.CanceledError("Session modifiée");
    config.doclynRetried = true;
    await refreshSession(failedSession, config.doclynRenewal);
    if (config.signal?.aborted || (failedSession && failedSession !== sessionKey())) throw new axios.CanceledError("Session modifiée");
    return client(config);
  });

  return client;
}

export const api = createApiClient(API_PATH);
