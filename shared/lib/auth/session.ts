import { RENEWAL_COOKIE, SESSION_COOKIE } from "./session-cookies";

type SessionHandler = (remote: boolean) => void;
const handlers = new Set<SessionHandler>();
const signalKey = "doclyn-session-notification";
let channel: BroadcastChannel | undefined;
let listening = false;
let localQueue: Promise<unknown> = Promise.resolve();

function cookie(name: string) {
  if (typeof document === "undefined") return "";
  const key = `${name}=`;
  return document.cookie.split(/;\s*/).find((entry) => entry.startsWith(key))?.slice(key.length) ?? "";
}

export function sessionKey() { return cookie(SESSION_COOKIE); }
export function renewalKey() { return cookie(RENEWAL_COOKIE); }

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  const notify = () => { for (const handler of handlers) handler(true); };
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(signalKey);
    channel.addEventListener("message", notify);
  } else {
    window.addEventListener("storage", (event) => { if (event.key === signalKey) notify(); });
  }
}

export function subscribeSession(handler: SessionHandler) {
  listen();
  handlers.add(handler);
  return () => { handlers.delete(handler); };
}

export function notifySessionChanged() {
  if (typeof window === "undefined") return;
  listen();
  for (const handler of handlers) handler(false);
  if (channel) channel.postMessage("changed");
  else {
    try { localStorage.setItem(signalKey, String(Date.now())); } catch { /* Storage may be unavailable. */ }
  }
}

export function withSessionLock<T>(action: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("doclyn-auth-session", action);
  }
  const next = localQueue.then(action, action);
  localQueue = next.catch(() => undefined);
  return next;
}
