import { test } from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { createSingleFlight } from "../shared/lib/auth/single-flight.ts";
import { QueryClient } from "@tanstack/react-query";
import { api, createApiClient } from "../shared/lib/http/api.ts";
import { refreshSession, resetRefreshFailure, sessionTransport } from "../shared/lib/http/refresh.ts";
import { profileQueryOptions, tenantQueryKey } from "../shared/lib/auth/session-query.ts";

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("single flight shares the same promise across callers and can recover from failure", async () => {
  const flight = createSingleFlight();
  const error = new Error("temporary");
  const first = flight.run(() => Promise.reject(error));
  const second = flight.run(() => assert.fail("started twice"));
  assert.equal(first, second);
  await assert.rejects(first, error);
  assert.equal(await flight.run(async () => "ready"), "ready");
});

function browser() {
  let marker = "doclyn-session=s1; doclyn-renewal=r1";
  globalThis.window = {};
  globalThis.document = { get cookie() { return marker; } };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { locks: { request: (_key, work) => work() } },
  });
  resetRefreshFailure();
  return (value) => { marker = value; };
}

function response(config, data, status = 200) {
  return { data, status, statusText: String(status), headers: {}, config };
}

function unauthorized(config) {
  return new axios.AxiosError("Unauthenticated", "ERR_BAD_REQUEST", config, {}, response(config, null, 401));
}

test("concurrent 401s share one refresh, queue new requests and replay a late 401", async () => {
  const setCookie = browser();
  const startRefresh = deferred();
  const finishRefresh = deferred();
  const releaseLate401 = deferred();
  let refreshes = 0;
  let freshRequests = 0;
  sessionTransport.defaults.adapter = async (config) => {
    assert.equal(config.url, "/auth/refresh");
    refreshes++;
    startRefresh.resolve();
    await finishRefresh.promise;
    setCookie("doclyn-session=s1; doclyn-renewal=r2");
    return response(config, {});
  };
  const make = () => {
    const client = createApiClient("/api/proxy/api/v1");
    client.defaults.adapter = async (config) => {
      if (config.doclynRenewal === "r1") {
        if (config.url === "/late") await releaseLate401.promise;
        throw unauthorized(config);
      }
      freshRequests++;
      return response(config, "ok");
    };
    return client;
  };
  const a = make();
  const b = make();
  const late = a.get("/late");
  const waiting = [a.get("/patients"), b.get("/notifications")];
  await startRefresh.promise;
  const queued = b.get("/reports");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(freshRequests, 0);
  finishRefresh.resolve();
  await Promise.all([...waiting, queued]);
  releaseLate401.resolve();
  await late;
  assert.equal(refreshes, 1);
  assert.equal(freshRequests, 4);
});

test("a replay that returns 401 never renews a second time", async () => {
  const setCookie = browser();
  const client = createApiClient("/api/proxy/api/v1");
  let attempts = 0;
  let refreshes = 0;
  client.defaults.adapter = async (config) => { attempts++; throw unauthorized(config); };
  sessionTransport.defaults.adapter = async (config) => {
    refreshes++;
    setCookie("doclyn-session=s1; doclyn-renewal=r2");
    return response(config, {});
  };
  await assert.rejects(client.get("/patients"), { status: 401 });
  assert.equal(attempts, 2);
  assert.equal(refreshes, 1);
  await assert.rejects(client.post("/auth/login", {}), { status: 401 });
  assert.equal(refreshes, 1);
});

test("a successful response from a previous browser session is discarded", async () => {
  const setCookie = browser();
  const requestStarted = deferred();
  const finish = deferred();
  const client = createApiClient("/api/proxy/api/v1");
  client.defaults.adapter = async (config) => {
    requestStarted.resolve();
    await finish.promise;
    return response(config, { private: true });
  };
  const request = client.get("/patients");
  await requestStarted.promise;
  setCookie("doclyn-session=s2; doclyn-renewal=r3");
  finish.resolve();
  await assert.rejects(request, { code: "ERR_CANCELED" });
});

test("an already-completed refresh in another tab is detected after acquiring its Web Lock", async () => {
  const setCookie = browser();
  const lock = deferred();
  navigator.locks.request = async (_name, work) => { await lock.promise; return work(); };
  sessionTransport.defaults.adapter = async () => assert.fail("another tab already refreshed");
  const current = refreshSession("s1", "r1");
  setCookie("doclyn-session=s1; doclyn-renewal=r2");
  lock.resolve();
  await current;
});

test("profile queries coalesce and a new identity receives a separate profile cache", async () => {
  const setCookie = browser();
  const queryClient = new QueryClient();
  const original = api.defaults.adapter;
  let requests = 0;
  api.defaults.adapter = async (config) => {
    requests++;
    assert.equal(config.url, "/auth/me");
    return response(config, { id: config.doclynSession });
  };
  try {
    const result = await Promise.all(Array.from({ length: 8 }, () => queryClient.fetchQuery(profileQueryOptions("s1"))));
    assert.ok(result.every((profile) => profile.id === "s1"));
    assert.equal(requests, 1);
    await queryClient.fetchQuery(profileQueryOptions("s1"));
    assert.equal(requests, 1);
    setCookie("doclyn-session=s2; doclyn-renewal=r2");
    assert.equal((await queryClient.fetchQuery(profileQueryOptions("s2"))).id, "s2");
    assert.equal(requests, 2);
  } finally {
    queryClient.clear();
    api.defaults.adapter = original;
  }
});

test("tenant cache is separate by hostname, session, user and organization", async () => {
  const queryClient = new QueryClient();
  const key = tenantQueryKey("doclyn.example", "s1", "u1", "org1");
  queryClient.setQueryData(key, { name: "Hôpital A" });
  for (const separate of [
    tenantQueryKey("other.example", "s1", "u1", "org1"),
    tenantQueryKey("doclyn.example", "s2", "u1", "org1"),
    tenantQueryKey("doclyn.example", "s1", "u2", "org1"),
    tenantQueryKey("doclyn.example", "s1", "u1", "org2"),
  ]) assert.equal(queryClient.getQueryData(separate), undefined);
  queryClient.clear();
});
