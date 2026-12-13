import "./testing/routes.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";

for (const name of Object.keys(process.env)) if (/^(PANCAKE_|PRINTSTASH_|HUB_|MAKERWORLD_)/.test(name)) delete process.env[name];

const root = path.resolve(import.meta.dirname, "../..");
const { createMockMakerWorld } = await import(pathToFileURL(path.join(root, "scripts/mock-makerworld.mjs")).href);
const { writeSettings } = await import("./store.ts");
const { fetchCdnFile } = await import("./makerworld.ts");
const { threemfName } = await import("./handoff.ts");
const { submissionId } = await import("./printstash.ts");
const printstashRoute = await import("../app/api/handoff/printstash/route.ts");
const pancakeRoute = await import("../app/api/handoff/pancake/route.ts");

const servers: http.Server[] = [];
async function listen(server: http.Server) {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
after(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
});

type Received = { path: string; auth?: string; form?: FormData };
type Reply = { status?: number; body?: unknown; headers?: Record<string, string>; hang?: boolean };

function fake(reply: (r: Received) => Reply) {
  const received: Received[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const type = req.headers["content-type"];
    const form = type ? await new Response(Buffer.concat(chunks), { headers: { "content-type": type } }).formData() : undefined;
    const r = { path: req.url!, auth: req.headers.authorization, form };
    received.push(r);
    const { status = 200, body = {}, headers, hang } = reply(r);
    if (hang) return;
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  });
  return { received, server };
}

const HANDOFF_ID = "0123456789abcdef0123456789abcdef";
let stashReply: (r: Received) => Reply | undefined = () => undefined;
let pancakeReply: Reply | undefined;
const jobs = new Map<string, string>();
const stash = fake((r) => {
  const custom = stashReply(r);
  if (custom) return custom;
  if (r.path === "/api/v1/ingest/model") {
    const id = String(r.form!.get("submission_id"));
    const duplicate = jobs.has(id);
    if (!duplicate) jobs.set(id, `job-${jobs.size + 1}`);
    return { status: 202, body: { job_id: jobs.get(id), duplicate } };
  }
  return { body: { job_id: r.path.split("/").pop(), kind: "ingestion.upload", state: "completed", model_id: 12, file_id: 34 } };
});
const pancake = fake(() => pancakeReply ?? { status: 201, body: { id: HANDOFF_ID, open_url: `http://pancake.lan/?handoff=${HANDOFF_ID}` } });

const mw = await listen(createMockMakerWorld());
const stashUrl = await listen(stash.server);
const pancakeUrl = await listen(pancake.server);

beforeEach(() => {
  Object.assign(process.env, {
    MAKERWORLD_API_BASE: mw,
    MAKERWORLD_CDN_BASE: mw,
    PRINTSTASH_URL: stashUrl,
    PRINTSTASH_TOKEN: "psm_test",
    PRINTSTASH_COLLECTION: "Hub/Models",
    PANCAKE_URL: pancakeUrl,
    PANCAKE_TOKEN: "slice-test",
    HUB_PUBLIC_URL: "http://hub.lan:3001",
  });
  delete process.env.HUB_HANDOFF_TIMEOUT_S;
  stashReply = () => undefined;
  pancakeReply = undefined;
  stash.received.length = 0;
  pancake.received.length = 0;
  writeSettings({ bambuToken: "bambu-test" });
});

async function post(route: typeof printstashRoute, body: unknown, headers: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  const res = await route.POST(
    new Request("http://hub.invalid/api/handoff", {
      method: "POST",
      headers: { host: "hub.lan:3001", "content-type": "application/json", "content-length": String(Buffer.byteLength(text)), ...headers },
      body: text,
    }),
  );
  return { status: res.status, body: await res.json() };
}

function golden(name: string, form: FormData) {
  const dir = path.join(root, "src/testdata/contract-out");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `handoff-meta.v1.${name}.json`), `${JSON.stringify(JSON.parse(String(form.get("meta"))), null, 2)}\n`);
}

test("the submission id follows the contract formula", () => {
  const bytes = Buffer.from("x");
  const sha = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
  assert.equal(submissionId(1234, 5678, bytes), sha(`hub-model\n1234\n5678\n${sha(bytes)}`));
});

test("downloaded files are named .3mf", () => {
  assert.equal(threemfName("../a/b: cube.3MF"), "a b cube.3mf");
  assert.equal(threemfName("..."), "model.3mf");
});

test("saving to PrintStash sends the 3MF and waits for the job; a repeat gets the same job", async () => {
  const first = await post(printstashRoute, { designId: 100, instanceId: 101 });
  assert.deepEqual(first, { status: 200, body: { printstash: { job_id: "job-1", model_id: 12, file_id: 34, model_url: `${stashUrl}/models/12` } } });
  const [upload] = stash.received;
  assert.equal(upload.auth, "Bearer psm_test");
  const file = upload.form!.get("file") as File;
  assert.equal(file.name, "Mock Calibration Cube.3mf");
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.ok((await JSZip.loadAsync(bytes, { checkCRC32: true })).file("3D/3dmodel.model"));
  assert.equal(upload.form!.get("model_name"), "Mock Calibration Cube");
  assert.equal(upload.form!.get("tags"), "mw-design-100");
  assert.equal(upload.form!.get("collection"), "Hub/Models");
  assert.equal(upload.form!.get("submission_id"), submissionId(100, 101, bytes));
  assert.deepEqual(await post(printstashRoute, { designId: 100, instanceId: 101 }), first);
  assert.equal(jobs.size, 1);
});

test("concurrent clicks share one run", async () => {
  const body = { designId: 110, instanceId: 111 };
  const [a, b] = await Promise.all([post(pancakeRoute, body), post(pancakeRoute, body)]);
  assert.equal(a.status, 200);
  assert.deepEqual(a, b);
  assert.equal(stash.received.filter((r) => r.path === "/api/v1/ingest/model").length, 1);
  assert.equal(pancake.received.length, 1);
});

test("via PrintStash, the handoff refers to the stored file", async () => {
  const res = await post(pancakeRoute, { designId: 12345, instanceId: 67890 });
  assert.equal(res.status, 200);
  assert.equal(res.body.handoff_id, HANDOFF_ID);
  assert.equal(res.body.printstash.model_id, 12);
  const [sent] = pancake.received;
  assert.equal(sent.path, "/api/v1/handoffs");
  assert.equal(sent.auth, "Bearer slice-test");
  assert.equal((sent.form!.get("file") as File).name, "Mock Calibration Cube.3mf");
  assert.deepEqual(JSON.parse(String(sent.form!.get("meta"))), {
    version: 1,
    source: { app: "makerhub", label: "Mock Calibration Cube", url: "http://hub.lan:3001/model/12345" },
    ref: { model_id: 12, file_id: 34 },
    import: { mode: "objects", printer: "Snapmaker U1 (0.4 nozzle)", new_project: true },
    return: { destination: "printstash" },
  });
  golden("hub-via-printstash", sent.form!);
});

test("a direct handoff refers to the MakerWorld ids and skips PrintStash", async () => {
  const res = await post(pancakeRoute, { designId: 200, instanceId: 201, via: "direct", importMode: "settings" });
  assert.equal(res.status, 200);
  assert.equal(res.body.printstash, undefined);
  assert.equal(stash.received.length, 0);
  const meta = JSON.parse(String(pancake.received[0].form!.get("meta")));
  assert.deepEqual(meta.ref, { design_id: 200, instance_id: 201 });
  assert.equal(meta.import.mode, "settings");
  assert.deepEqual(meta.return, { destination: "printstash" });
  golden("hub-direct", pancake.received[0].form!);

  delete process.env.PRINTSTASH_URL;
  delete process.env.HUB_PUBLIC_URL;
  assert.equal((await post(pancakeRoute, { designId: 200, instanceId: 201 })).status, 200);
  const bare = JSON.parse(String(pancake.received[1].form!.get("meta")));
  assert.equal(bare.return, undefined);
  assert.equal(bare.source.url, undefined);
  golden("hub-direct-minimal", pancake.received[1].form!);
});

test("the print profile is carried only when configured", async () => {
  process.env.PANCAKE_PROCESS = "0.20mm Standard";
  try {
    for (const via of ["printstash", "direct"]) {
      assert.equal((await post(pancakeRoute, { designId: 400, instanceId: 401, via })).status, 200);
      const meta = JSON.parse(String(pancake.received.at(-1)!.form!.get("meta")));
      assert.deepEqual(meta.import, { mode: "objects", printer: "Snapmaker U1 (0.4 nozzle)", process: "0.20mm Standard", new_project: true });
    }
  } finally {
    delete process.env.PANCAKE_PROCESS;
  }
  assert.equal((await post(pancakeRoute, { designId: 400, instanceId: 401 })).status, 200);
  assert.equal("process" in JSON.parse(String(pancake.received.at(-1)!.form!.get("meta"))).import, false);
});

test("cross-site, malformed and unconfigured requests are refused", async () => {
  const body = { designId: 300, instanceId: 301 };
  for (const route of [printstashRoute, pancakeRoute]) {
    const cross = await post(route, body, { origin: "http://evil.example" });
    assert.deepEqual([cross.status, cross.body.code], [403, "cross_site_request"]);
    assert.equal((await post(route, body, { "content-type": "text/plain" })).status, 415);
    const bad = await post(route, { designId: 300, instanceId: 0 });
    assert.deepEqual([bad.status, bad.body.code], [400, "invalid_request"]);
  }
  assert.equal((await post(pancakeRoute, { ...body, via: "x" })).status, 400);
  delete process.env.PRINTSTASH_COLLECTION;
  const noStash = await post(pancakeRoute, { ...body, via: "printstash" });
  assert.deepEqual([noStash.status, noStash.body.code, noStash.body.feature], [409, "feature_disabled", "printstash"]);
  assert.equal((await post(printstashRoute, body)).status, 409);
  delete process.env.PANCAKE_URL;
  assert.equal((await post(pancakeRoute, body)).body.feature, "pancake");
  assert.equal(stash.received.length + pancake.received.length, 0);
});

test("upstream failures become fixed messages and codes", async () => {
  const body = { designId: 400, instanceId: 401 };
  const expect = async (route: typeof printstashRoute, status: number, error: Record<string, unknown>) => {
    const res = await post(route, body);
    const { error: message, ...rest } = res.body;
    assert.deepEqual([res.status, rest], [status, error]);
    assert.doesNotMatch(message, /127\.0\.0\.1|psm_|secret/);
  };

  stashReply = () => ({ status: 307, headers: { location: `${pancakeUrl}/steal` } });
  await expect(printstashRoute, 502, { code: "printstash_rejected", upstream_status: 307 });
  assert.equal(pancake.received.length, 0);

  stashReply = () => ({ status: 403, body: { detail: "collection_required" } });
  await expect(printstashRoute, 502, { code: "printstash_auth_failed", upstream_status: 403, upstream_code: "collection_required" });

  stashReply = () => ({ status: 500, body: { detail: "secret at http://10.0.0.1" } });
  await expect(printstashRoute, 502, { code: "printstash_rejected", upstream_status: 500 });

  stashReply = (r) => (r.path.startsWith("/api/v1/jobs/") ? { body: { state: "failed", error: "mesh_invalid" } } : undefined);
  await expect(printstashRoute, 502, { code: "printstash_ingest_failed", upstream_code: "mesh_invalid" });

  stashReply = () => undefined;
  pancakeReply = { status: 429, body: { code: "handoff_limit_reached" } };
  await expect(pancakeRoute, 502, { code: "pancake_rejected", upstream_status: 429, upstream_code: "handoff_limit_reached" });
  pancakeReply = { status: 302, headers: { location: "http://elsewhere.invalid/" } };
  await expect(pancakeRoute, 502, { code: "pancake_rejected", upstream_status: 302 });
  pancakeReply = { status: 201, body: { id: HANDOFF_ID, open_url: "javascript:alert(1)" } };
  await expect(pancakeRoute, 502, { code: "pancake_rejected" });

  process.env.PANCAKE_URL = "http://127.0.0.1:1";
  await expect(pancakeRoute, 502, { code: "pancake_unreachable" });
});

test("the whole request is bounded", async () => {
  process.env.HUB_HANDOFF_TIMEOUT_S = "0.5";
  stashReply = (r) => (r.path.startsWith("/api/v1/jobs/") ? { body: { state: "running" } } : undefined);
  const pending = await post(printstashRoute, { designId: 500, instanceId: 501 });
  assert.deepEqual([pending.status, pending.body.code], [504, "printstash_timeout"]);
  pancakeReply = { hang: true };
  const hung = await post(pancakeRoute, { designId: 500, instanceId: 501, via: "direct" });
  assert.deepEqual([hung.status, hung.body.code], [504, "pancake_timeout"]);
});

test("MakerWorld errors keep their code with a fixed message", async () => {
  writeSettings({ bambuToken: undefined });
  const res = await post(printstashRoute, { designId: 600, instanceId: 601 });
  assert.deepEqual([res.status, res.body.code], [401, "login_required"]);
});

test("the CDN download follows three redirects on the CDN only and is capped", async () => {
  const cdn = await listen(
    http.createServer((req, res) => {
      const hops = Number(req.url!.slice(1));
      if (req.url === "/away") res.writeHead(302, { location: `${mw}/cdn/1.3mf` }).end();
      else if (hops > 0) res.writeHead(302, { location: `/${hops - 1}` }).end();
      else res.end("PK-file");
    }),
  );
  process.env.MAKERWORLD_CDN_BASE = cdn;
  const bounded = { signal: AbortSignal.timeout(5000) };
  assert.equal(String(await fetchCdnFile("https://cdn.invalid/3", bounded)), "PK-file");
  await assert.rejects(fetchCdnFile("https://cdn.invalid/4", bounded), /too often/);
  await assert.rejects(fetchCdnFile("https://cdn.invalid/away", bounded), /unexpected/);
  await assert.rejects(fetchCdnFile("https://cdn.invalid/0", bounded, 3), /too large/);
  delete process.env.MAKERWORLD_CDN_BASE;
  await assert.rejects(fetchCdnFile(`${cdn}/0`, bounded), /unexpected/);
});
