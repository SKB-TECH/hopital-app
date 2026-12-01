import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";

process.env.HOSPITAL_API_URL = "https://backend.example";
const { POST, GET } = await import("../app/api/proxy/[...path]/route.ts");
const host = "https://doclyn.example";
const context = (action) => ({ params: Promise.resolve({ path: ["api", "v1", "auth", action] }) });

function request(action, options = {}) {
  return new NextRequest(`${host}/api/proxy/api/v1/auth/${action}`, {
    method: options.method ?? "POST",
    headers: { origin: host, ...options.headers },
    body: options.body,
  });
}

function token(suffix) {
  return `header.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 300 })).toString("base64url")}.${suffix}`;
}

test("login returns profile only and writes host-only secure HttpOnly token cookies", async (t) => {
  const accessToken = token("a");
  const refreshToken = token("b");
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://backend.example/api/v1/auth/login");
    assert.equal(options.redirect, "error");
    return Response.json({ accessToken, refreshToken, user: { id: "u", organizationId: "org" } });
  });
  const result = await POST(request("login", { body: "{}" }), context("login"));
  assert.deepEqual(await result.json(), { user: { id: "u", organizationId: "org" } });
  assert.match(result.headers.get("cache-control"), /no-store/);
  for (const name of ["accessToken", "refreshToken"]) {
    const cookie = result.cookies.get(name);
    assert.equal(cookie.httpOnly, true);
    assert.equal(cookie.secure, true);
    assert.equal(cookie.sameSite, "lax");
    assert.equal(cookie.path, "/");
    assert.equal(cookie.domain, undefined);
  }
  assert.equal(result.cookies.get("doclyn-session").httpOnly, false);
});

test("refresh uses the proxy cookie and keeps the logical session, not a client-supplied token", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://backend.example/api/v1/auth/refresh");
    assert.deepEqual(JSON.parse(options.body), { refreshToken: "old-cookie" });
    return Response.json({ accessToken: token("c"), refreshToken: token("d"), user: { id: "u" } });
  });
  const result = await POST(request("refresh", {
    headers: { cookie: "refreshToken=old-cookie; doclyn-session=session-1" },
    body: JSON.stringify({ refreshToken: "ignored" }),
  }), context("refresh"));
  assert.equal(result.cookies.get("doclyn-session").value, "session-1");
  assert.ok(result.cookies.get("doclyn-renewal").value);
  assert.deepEqual(await result.json(), { user: { id: "u" } });
});

test("losing a backend rotation does not overwrite the winning cookies", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ message: "Conflict" }, { status: 409 }));
  const result = await POST(request("refresh", { headers: { cookie: "refreshToken=old" } }), context("refresh"));
  assert.equal(result.status, 409);
  assert.equal(result.headers.get("set-cookie"), null);
});

test("cross-origin auth mutation never reaches the upstream", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => assert.fail("called upstream"));
  const result = await POST(request("logout", { headers: { origin: "https://other.example" } }), context("logout"));
  assert.equal(result.status, 403);
  assert.equal(upstream.mock.callCount(), 0);
});

test("logout revokes the refresh cookie when access has expired, then clears all cookies", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://backend.example/api/v1/auth/revoke");
    assert.deepEqual(JSON.parse(options.body), { refreshToken: "renewal-cookie" });
    return new Response(null, { status: 204 });
  });
  const result = await POST(request("logout", { headers: { cookie: "refreshToken=renewal-cookie" } }), context("logout"));
  assert.equal(result.status, 204);
  assert.equal(result.cookies.getAll().length, 4);
  assert.ok(result.cookies.getAll().every((cookie) => cookie.maxAge === 0));
});

test("auth/me forwards only the access cookie as a bearer token", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.headers.get("authorization"), "Bearer access-cookie");
    assert.equal(options.headers.get("cookie"), null);
    return Response.json({ id: "u" });
  });
  const result = await GET(request("me", { method: "GET", headers: { cookie: "accessToken=access-cookie; refreshToken=renewal-cookie; doclyn-session=s1" } }), context("me"));
  assert.deepEqual(await result.json(), { id: "u" });
});
