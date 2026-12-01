"use client";

import { useSyncExternalStore } from "react";
import { sessionKey, subscribeSession } from "@/shared/lib/auth/session";

const serverSessionKey = () => "";

export function useSessionKey() {
  return useSyncExternalStore(subscribeSession, sessionKey, serverSessionKey);
}
