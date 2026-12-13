import "./testing/routes.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Settings } from "./store.ts";

for (const name of Object.keys(process.env)) if (/^(PANCAKE_|PRINTSTASH_|HUB_|SLICER_|MAKERWORLD_)/.test(name)) delete process.env[name];

// A stand-in OrcaSlicer install, so "auto" does not depend on this machine.
const orca = path.join(process.env.DATA_DIR!, "orca");
for (const kind of ["machine", "process", "filament"]) fs.mkdirSync(path.join(orca, "profiles/Snapmaker", kind), { recursive: true });
fs.writeFileSync(path.join(orca, "bin"), "");
process.env.SLICER_BIN = path.join(orca, "bin");
process.env.SLICER_PROFILES = path.join(orca, "profiles");

const { integrationConfig, integrationPatch, publicIntegrations } = await import("./integrations.ts");
const { localSlicer, slicerInstalled } = await import("./localSlicer.ts");
const { GET } = await import("../app/api/integrations/route.ts");
const presets = await import("../app/api/presets/route.ts");
const jobs = await import("../app/api/jobs/route.ts");
const platePrint = await import("../app/api/plate/print/route.ts");
const jobFile = await import("../app/api/jobs/[id]/file/route.ts");
const toolpath = await import("../app/api/jobs/[id]/toolpath/route.ts");
const printerStatus = await import("../app/api/printer/status/route.ts");
const power = await import("../app/api/printer/power/route.ts");
const { cdnUrl } = await import("./makerworld.ts");

const base: Settings = { tools: [] };

function patched(body: Record<string, unknown>, current = base, env = {}) {
  const r = integrationPatch(body, current, env);
  assert.ok("patch" in r, JSON.stringify(r));
  return { ...current, ...r.patch };
}

test("GET /api/integrations follows the environment at runtime", async () => {
  assert.deepEqual(await (await GET()).json(), {
    slim: false,
    local_slicer: { enabled: true },
    pancake: { configured: false, printer: null, process: null, import_mode: "objects" },
    printstash: { configured: false, public_url: null },
  });
  Object.assign(process.env, { PANCAKE_URL: "http://pancake:6868", PRINTSTASH_URL: "http://ps:3000", PRINTSTASH_COLLECTION: "Hub" });
  const both = await (await GET()).json();
  assert.deepEqual(both.local_slicer, { enabled: true }, "Pancake does not disable slicing");
  assert.deepEqual(both.pancake, { configured: true, printer: "Snapmaker U1 (0.4 nozzle)", process: null, import_mode: "objects" });
  process.env.PANCAKE_PROCESS = "0.20mm Standard";
  assert.equal((await (await GET()).json()).pancake.process, "0.20mm Standard");
  delete process.env.PANCAKE_PROCESS;
  assert.deepEqual(both.printstash, { configured: true, public_url: "http://ps:3000" });
  process.env.HUB_LOCAL_SLICER = "off";
  delete process.env.PRINTSTASH_COLLECTION;
  const off = await (await GET()).json();
  assert.deepEqual(off.local_slicer, { enabled: false, reason: "mode_off" });
  assert.equal(off.printstash.configured, false, "a collection is required");
  for (const name of ["PANCAKE_URL", "PRINTSTASH_URL", "HUB_LOCAL_SLICER"]) delete process.env[name];
});

test("detection needs the binary and the profiles", () => {
  assert.equal(slicerInstalled(), true);
  assert.equal(slicerInstalled(path.join(orca, "missing")), false);
  assert.equal(slicerInstalled(path.join(orca, "bin"), path.join(orca, "missing")), false);
  assert.deepEqual(localSlicer({}, false), { enabled: false, reason: "no_slicer_binary" });
});

test("only the slicing routes are gated", async () => {
  process.env.HUB_LOCAL_SLICER = "off";
  const post = () => new Request("http://localhost/x", { method: "POST" });
  const ctx = { params: Promise.resolve({ id: "nope" }) } as never;
  const gated = [
    await presets.GET(),
    await jobs.POST(post()),
    await platePrint.POST(post()),
    await jobFile.GET(post() as never, ctx),
    await toolpath.GET(post() as never, ctx),
  ];
  for (const res of gated) {
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { error: "Local slicing is disabled.", code: "feature_disabled", feature: "local_slicer" });
  }
  assert.equal((await jobs.GET()).status, 200);
  assert.equal((await (await printerStatus.GET(new Request("http://localhost/x"))).json()).configured, false);
  assert.deepEqual(await (await power.GET()).json(), { configured: false });
  delete process.env.HUB_LOCAL_SLICER;
});

test("the environment wins and locks the field", () => {
  const saved = patched({ pancakeUrl: "http://stored:1/", pancakeToken: "stored" });
  assert.equal(integrationConfig(saved, {}).pancakeUrl, "http://stored:1");
  const env = { PANCAKE_URL: "http://env:2", PANCAKE_TOKEN: "envtoken" };
  assert.equal(integrationConfig(saved, env).pancakeToken, "envtoken");
  assert.deepEqual(publicIntegrations(saved, env).envLocked, ["pancakeUrl", "pancakeToken"]);
  assert.equal(patched({ pancakeUrl: "http://other:3" }, saved, env).pancakeUrl, "http://stored:1");
});

test("tokens never follow another URL", () => {
  const saved = patched({ pancakeUrl: "http://a:1", pancakeToken: "secret" });
  assert.equal(integrationConfig(saved, {}).pancakeToken, "secret");
  assert.equal(patched({ pancakeUrl: "http://a:1/", pancakeToken: "" }, saved).pancakeToken, "secret");
  assert.equal(patched({ pancakeUrl: "http://b:1" }, saved).pancakeToken, undefined);
  assert.equal(patched({ pancakeToken: null }, saved).pancakeToken, undefined);
  assert.equal(integrationConfig(saved, { PANCAKE_URL: "http://b:1" }).pancakeToken, "");
  assert.equal(integrationConfig(saved, { PANCAKE_TOKEN: "envtoken" }).pancakeToken, "secret", "an env token stays away from a stored URL");
  assert.ok(!JSON.stringify(publicIntegrations(saved, {})).includes("secret"));
});

test("bad values are refused", () => {
  for (const body of [
    { pancakeUrl: "ftp://x" },
    { printstashPublicUrl: "javascript:alert(1)" },
    { hubPublicUrl: "http://user:pw@hub" },
    { pancakeImportMode: "all" },
    { printstashUrl: "http://ps:3000" },
  ]) {
    assert.ok("error" in integrationPatch(body, base, {}), JSON.stringify(body));
  }
  assert.equal(patched({ printstashUrl: "http://ps:3000", printstashCollection: "Hub" }).printstashCollection, "Hub");
});

test("the CDN override replaces only the host", () => {
  const link = "https://cdn.example/a/b.3mf?sig=1%2F2";
  assert.equal(cdnUrl(link), link);
  process.env.MAKERWORLD_CDN_BASE = "http://mock:9/";
  assert.equal(cdnUrl(link), "http://mock:9/a/b.3mf?sig=1%2F2");
  delete process.env.MAKERWORLD_CDN_BASE;
});

test("the print profile is a trimmed optional text setting", () => {
  assert.equal(integrationConfig(base, {}).pancakeProcess, "");
  assert.equal(patched({ pancakeProcess: "  0.20mm Standard " }).pancakeProcess, "0.20mm Standard");
  assert.equal(integrationConfig({ ...base, pancakeProcess: "A" }, { PANCAKE_PROCESS: "B" }).pancakeProcess, "B");
});
