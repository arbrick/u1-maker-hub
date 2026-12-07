import "./testing/routes.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { assertSameSite, RequestRejected } = await import("./csrf.ts");
const settingsRoute = await import("../app/api/settings/route.ts");
const sendRoute = await import("../app/api/jobs/[id]/send/route.ts");

function request(headers: Record<string, string>, body?: string, method = "POST") {
  const extra: Record<string, string> = body ? { "content-length": String(Buffer.byteLength(body)) } : {};
  return new Request("http://hub.invalid/x", { method, headers: { ...extra, ...headers }, body });
}

function rejected(req: Request, json = true) {
  try {
    assertSameSite(req, { json });
    return null;
  } catch (err) {
    assert.ok(err instanceof RequestRejected);
    return [err.status, err.code];
  }
}

const CROSS_SITE = [403, "cross_site_request"];
const put = (headers: Record<string, string>, body: unknown) => settingsRoute.PUT(request(headers, JSON.stringify(body), "PUT"));

test("(a) a bodyless same-origin send still reaches the handler", async () => {
  const res = await sendRoute.POST(
    request({ host: "hub.lan:3001", origin: "http://hub.lan:3001" }) as never,
    { params: Promise.resolve({ id: "nope" }) } as never,
  );
  assert.notEqual(res.status, 403);
  assert.notEqual(res.status, 415);
  assert.match((await res.json()).error, /job/i);
});

test("(b) a JSON settings PUT from the UI still succeeds", async () => {
  const headers = { host: "192.168.1.5:3000", origin: "http://192.168.1.5:3000", "content-type": "application/json", "sec-fetch-site": "same-origin" };
  const res = await put(headers, { printerHost: "192.168.1.42" });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).printerHost, "192.168.1.42");
});

test("(c) a bodyless request with a foreign Origin is refused", () => {
  assert.deepEqual(rejected(request({ host: "hub.lan", origin: "http://evil.example" })), CROSS_SITE);
  assert.deepEqual(rejected(request({ host: "hub.lan", origin: "null" })), CROSS_SITE);
  assert.deepEqual(rejected(request({ host: "hub.lan", "sec-fetch-site": "same-site" })), CROSS_SITE);
});

test("(d) hub.lan passes without HUB_PUBLIC_URL", () => {
  assert.equal(rejected(request({ host: "hub.lan", origin: "http://hub.lan:3001" })), null);
  assert.equal(rejected(request({ host: "hub.lan:3001", origin: "http://hub.lan:3001" })), null);
  assert.deepEqual(rejected(request({ host: "hub.lan:3000", origin: "http://hub.lan:3001" })), CROSS_SITE);
});

test("(e) only a non-JSON body is 415", () => {
  assert.deepEqual(rejected(request({ host: "localhost", "content-type": "text/plain" }, "a=1")), [415, "invalid_request"]);
  assert.deepEqual(rejected(request({ host: "localhost", "transfer-encoding": "chunked" })), [415, "invalid_request"]);
  assert.equal(rejected(request({ host: "localhost", "content-type": "text/plain" }, "a=1"), false), null);
  assert.equal(rejected(request({ host: "localhost", "content-length": "0" })), null);
  assert.equal(rejected(request({ host: "localhost", "content-type": "application/json; charset=utf-8" }, "{}")), null);
});

test("(f) a rebinding Host is refused until listed", async () => {
  const headers = { host: "evil.example", origin: "http://evil.example", "content-type": "application/json" };
  assert.deepEqual(rejected(request(headers, "{}")), CROSS_SITE);
  const res = await put(headers, {});
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "Cross-site requests are not allowed.", code: "cross_site_request" });
  process.env.HUB_ALLOWED_HOSTS = "other.example, evil.example";
  assert.equal(rejected(request(headers, "{}")), null);
  assert.equal((await put(headers, {})).status, 200);
  delete process.env.HUB_ALLOWED_HOSTS;
});

test("the Host predicate", () => {
  for (const host of ["localhost:3000", "127.0.0.1", "[::1]:3000", "10.1.2.3", "172.31.0.1", "169.254.1.1", "100.100.1.1", "[fd00::1]", "[fe80::1]", "nas", "u1.local"]) {
    assert.equal(rejected(request({ host })), null, host);
  }
  for (const host of ["8.8.8.8", "172.32.0.1", "[2001:db8::1]", "hub.example.com", "local.evil.example", "nas@evil.example", ""]) {
    assert.deepEqual(rejected(request({ host })), CROSS_SITE, host);
  }
  process.env.HUB_PUBLIC_URL = "https://hub.example.com";
  assert.equal(rejected(request({ host: "hub.example.com", origin: "https://hub.example.com" })), null);
  assert.equal(rejected(request({ host: "hub.example.com:443", origin: "https://hub.example.com" })), null);
  delete process.env.HUB_PUBLIC_URL;
});
