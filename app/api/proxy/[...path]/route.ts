import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { ACCESS_COOKIE, REFRESH_COOKIE, RENEWAL_COOKIE, SESSION_COOKIE } from "@/shared/lib/auth/session-cookies";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const API_BASE_URL = (process.env.HOSPITAL_API_URL || process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/+$/, "");

function buildUpstreamUrl(path: string[] | undefined, search: string) {
  const pathString = path?.length ? path.map(encodeURIComponent).join("/") : "";
  return `${API_BASE_URL}/${pathString}${search || ""}`;
}
function buildHeaders(req: NextRequest) {
  const headers = new Headers();
  for (const key of ["content-type", "accept", "authorization", "x-request-id"]) {
    const value = req.headers.get(key);
    if (value) headers.set(key, value);
  }
  if (!headers.get("authorization")) {
    const accessToken = req.cookies.get(ACCESS_COOKIE)?.value;
    if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  }
  headers.set("x-forwarded-host", req.headers.get("host") || req.nextUrl.host);
  return headers;
}
type ProxyCtx = { params: Promise<{ path: string[] }> };
const privateHeaders = { "cache-control": "private, no-store" };

function serviceUnavailable(status: number) {
  return NextResponse.json({ message: "Le service est momentanément indisponible." }, { status, headers: privateHeaders });
}

function cookieOptions(req: NextRequest, httpOnly: boolean) {
  return { path: "/", sameSite: "lax" as const, secure: process.env.NODE_ENV === "production" || req.nextUrl.protocol === "https:", httpOnly };
}

function tokenLifetime(token: string) {
  const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
  if (!Number.isSafeInteger(payload.exp)) throw new Error("Invalid session response");
  const seconds = payload.exp - Math.floor(Date.now() / 1000);
  if (seconds <= 0) throw new Error("Expired session response");
  return seconds;
}

function clearSession(req: NextRequest, response: NextResponse) {
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, SESSION_COOKIE, RENEWAL_COOKIE]) {
    response.cookies.set(name, "", { ...cookieOptions(req, name === ACCESS_COOKIE || name === REFRESH_COOKIE), maxAge: 0 });
  }
}

function isSameOrigin(req: NextRequest) {
  if (["cross-site", "same-site"].includes(req.headers.get("sec-fetch-site") ?? "")) return false;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const source = new URL(origin);
    const protocol = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() || req.nextUrl.protocol.slice(0, -1);
    return source.protocol === `${protocol}:` && source.host === (req.headers.get("host") ?? req.nextUrl.host);
  } catch {
    return false;
  }
}

async function proxyAuth(req: NextRequest, action: string) {
  const refreshToken = req.cookies.get(REFRESH_COOKIE)?.value;
  if (action === "refresh" && !refreshToken) {
    return NextResponse.json({ message: "Session expirée" }, { status: 401, headers: privateHeaders });
  }
  if (action === "logout") {
    const headers = buildHeaders(req);
    let failed = false;
    if (refreshToken) {
      headers.delete("authorization");
      headers.set("content-type", "application/json");
      try {
        const upstream = await fetch(buildUpstreamUrl(["api", "v1", "auth", "revoke"], ""), {
          method: "POST", headers, body: JSON.stringify({ refreshToken }), cache: "no-store", redirect: "error",
        });
        failed = !upstream.ok && upstream.status !== 401;
      } catch { failed = true; }
    }
    const response = failed
      ? NextResponse.json({ message: "Révocation de session indisponible" }, { status: 502, headers: privateHeaders })
      : new NextResponse(null, { status: 204, headers: privateHeaders });
    clearSession(req, response);
    return response;
  }

  const headers = buildHeaders(req);
  headers.delete("authorization");
  headers.set("content-type", "application/json");
  const body = action === "refresh" ? JSON.stringify({ refreshToken }) : await req.text();
  const upstream = await fetch(buildUpstreamUrl(["api", "v1", "auth", action], ""), {
    method: "POST", headers, body, cache: "no-store", redirect: "error",
  });
  if (!upstream.ok) {
    if (upstream.status >= 500) return serviceUnavailable(upstream.status);
    const error = await upstream.json().catch(() => null);
    return NextResponse.json({ message: error?.message ?? "Authentification indisponible" }, { status: upstream.status, headers: privateHeaders });
  }
  const { accessToken, refreshToken: nextRefreshToken, user } = await upstream.json();
  if (typeof accessToken !== "string" || typeof nextRefreshToken !== "string" || !user?.id) throw new Error("Invalid session response");
  const accessAge = tokenLifetime(accessToken);
  const refreshAge = tokenLifetime(nextRefreshToken);
  const response = NextResponse.json({ user }, { headers: privateHeaders });
  response.cookies.set(ACCESS_COOKIE, accessToken, { ...cookieOptions(req, true), maxAge: accessAge });
  response.cookies.set(REFRESH_COOKIE, nextRefreshToken, { ...cookieOptions(req, true), maxAge: refreshAge });
  const session = action === "refresh" ? req.cookies.get(SESSION_COOKIE)?.value : undefined;
  response.cookies.set(SESSION_COOKIE, session || randomUUID(), { ...cookieOptions(req, false), maxAge: refreshAge });
  response.cookies.set(RENEWAL_COOKIE, randomUUID(), { ...cookieOptions(req, false), maxAge: refreshAge });
  return response;
}

async function proxy(method: string, req: NextRequest, ctx: ProxyCtx) {
  if (process.env.DOCLYN_DESKTOP_RUNTIME_PROOF) return serviceUnavailable(503);
  if (!API_BASE_URL || API_BASE_URL === req.nextUrl.origin) {
    return serviceUnavailable(503);
  }
  const { path } = await Promise.resolve(ctx.params);
  if (path.some((part) => part === "." || part === ".." || part.includes("/") || part.includes("\\"))) {
    return NextResponse.json({ message: "Requête invalide" }, { status: 400 });
  }
  if (method !== "GET" && method !== "HEAD" && !isSameOrigin(req)) {
    return NextResponse.json({ message: "Origine non autorisée" }, { status: 403, headers: privateHeaders });
  }
  try {
    const [namespace, action] = path.slice(-2).map((part) => part.toLowerCase());
    if (namespace === "auth" && ["login", "refresh", "logout"].includes(action)) {
      if (method !== "POST") return new NextResponse(null, { status: 405, headers: { ...privateHeaders, allow: "POST" } });
      return await proxyAuth(req, action);
    }
    if (method === "GET" && namespace === "auth" && action === "me" && !req.cookies.has(SESSION_COOKIE) && req.cookies.has(REFRESH_COOKIE) && !req.headers.has("authorization")) {
      return NextResponse.json({ message: "Renouvellement de session requis" }, { status: 401, headers: privateHeaders });
    }
    const init: RequestInit = { method, headers: buildHeaders(req), cache: "no-store", redirect: "error" };
    if (method !== "GET" && method !== "HEAD") init.body = await req.arrayBuffer();
    let upstream = await fetch(buildUpstreamUrl(path, req.nextUrl.search), init);
    if (upstream.status === 404 && path?.[0] !== "api") {
      upstream = await fetch(buildUpstreamUrl(["api", "v1", ...path], req.nextUrl.search), init);
    }
    if (upstream.status >= 500) return serviceUnavailable(upstream.status);
    const streaming = method === "GET" && namespace === "notifications" && action === "stream" && upstream.headers.get("content-type")?.startsWith("text/event-stream");
    const body = [204, 205, 304].includes(upstream.status) ? null : streaming ? upstream.body : await upstream.arrayBuffer();
    const responseHeaders: Record<string, string> = { "content-type": upstream.headers.get("content-type") || "application/json", ...privateHeaders };
    const contentDisposition = upstream.headers.get("content-disposition");
    if (streaming) {
      responseHeaders["cache-control"] = "private, no-cache, no-transform";
      responseHeaders["x-accel-buffering"] = "no";
    }
    if (contentDisposition) responseHeaders["content-disposition"] = contentDisposition;
    const res = new NextResponse(body, { status: upstream.status, headers: responseHeaders });
    if (namespace === "auth" && action === "change-password" && upstream.ok) clearSession(req, res);
    return res;
  } catch {
    return serviceUnavailable(502);
  }
}
export async function GET(req: NextRequest, ctx: ProxyCtx) { return proxy("GET", req, ctx); }
export async function POST(req: NextRequest, ctx: ProxyCtx) { return proxy("POST", req, ctx); }
export async function PUT(req: NextRequest, ctx: ProxyCtx) { return proxy("PUT", req, ctx); }
export async function PATCH(req: NextRequest, ctx: ProxyCtx) { return proxy("PATCH", req, ctx); }
export async function DELETE(req: NextRequest, ctx: ProxyCtx) { return proxy("DELETE", req, ctx); }
export async function OPTIONS() { return new NextResponse(null, { status: 204 }); }
