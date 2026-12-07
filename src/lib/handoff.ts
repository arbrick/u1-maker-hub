import fs from "node:fs";
import { RequestRejected } from "./csrf.ts";
import { downloadInstance, getDesign, MakerWorldError } from "./makerworld.ts";
import { IMPORT_MODES, integrationConfig, type ImportMode } from "./integrations.ts";
import { readSettings } from "./store.ts";

/** What the PrintStash and PancakeSlicer handoffs share: errors, the time budget, upstream calls and the 3MF. */

export type Upstream = "printstash" | "pancake";
export type Config = ReturnType<typeof integrationConfig>;
export type HandoffInput = { designId: number; instanceId: number; via?: "printstash" | "direct"; importMode?: ImportMode };

const NAMES = { printstash: "PrintStash", pancake: "PancakeSlicer" };
const FAILURES = {
  unreachable: [502, "could not be reached."],
  auth_failed: [502, "did not accept the Hub's token."],
  rejected: [502, "rejected the request."],
  timeout: [504, "did not finish in time."],
  ingest_failed: [502, "could not import the file."],
} as const;

export class HandoffError extends Error {
  status: number;
  code: string;
  extra: Record<string, unknown>;
  constructor(message: string, status: number, code: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function upstreamError(app: Upstream, kind: keyof typeof FAILURES, status?: number, upstreamCode?: unknown) {
  const [httpStatus, text] = FAILURES[kind];
  const extra: Record<string, unknown> = {};
  if (status !== undefined) extra.upstream_status = status;
  if (typeof upstreamCode === "string" && /^[a-z0-9_]{1,64}$/.test(upstreamCode)) extra.upstream_code = upstreamCode;
  return new HandoffError(`${NAMES[app]} ${text}`, httpStatus, `${app}_${kind}`, extra);
}

export const featureDisabled = (feature: Upstream) =>
  new HandoffError(`${NAMES[feature]} is not configured.`, 409, "feature_disabled", { feature });

export const config = () => integrationConfig(readSettings());

export const printstashConfigured = (c: Config) => Boolean(c.printstashUrl && c.printstashCollection);

/** The moment by which the whole request must be done (HUB_HANDOFF_TIMEOUT_S). */
export function deadline() {
  const seconds = Number(process.env.HUB_HANDOFF_TIMEOUT_S);
  return Date.now() + (seconds > 0 ? Math.min(seconds, 3600) : 120) * 1000;
}

export const timeLeft = (until: number) => AbortSignal.timeout(Math.max(1, Math.ceil(until - Date.now())));

/** One server-to-server call that answers a JSON object, with every failure typed. */
export async function upstreamJson(app: Upstream, url: string, token: string, until: number, init: RequestInit = {}) {
  const signal = timeLeft(until);
  let res: Response;
  let text: string;
  try {
    res = await fetch(url, {
      ...init,
      headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      cache: "no-store",
      redirect: "manual",
      signal,
    });
    text = await res.text();
  } catch {
    throw upstreamError(app, signal.aborted ? "timeout" : "unreachable");
  }
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") body = parsed;
  } catch {}
  if (res.ok) return body;
  const kind = res.status === 401 || res.status === 403 ? "auth_failed" : "rejected";
  throw upstreamError(app, kind, res.status, app === "printstash" ? body.detail : body.code);
}

const flights = new Map<string, Promise<unknown>>();

/** Callers asking for the same thing while it is in progress share one run. */
export function singleFlight<T>(key: string, run: () => Promise<T>): Promise<T> {
  let flight = flights.get(key) as Promise<T> | undefined;
  if (!flight) {
    flight = run().finally(() => flights.delete(key));
    flights.set(key, flight);
  }
  return flight;
}

/** Cuts by code points, the unit JSON Schema's maxLength counts. */
export const truncate = (text: string, max: number) => Array.from(text).slice(0, max).join("");

export function threemfName(title: string) {
  const base = title
    .replace(/\.3mf$/i, "")
    .replace(/[\p{Cc}/\\:*?"<>|]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "");
  return `${truncate(base, 120).trim() || "model"}.3mf`;
}

export type Model = { bytes: Buffer<ArrayBuffer>; filename: string; title: string };

async function makerWorld<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    // fetch reports network failures as TypeError and an expired budget as TimeoutError.
    if (err instanceof TypeError || (err as Error).name === "TimeoutError") throw new MakerWorldError("MakerWorld did not answer.", 502);
    throw err;
  }
}

export function fetchModel({ designId, instanceId }: HandoffInput, until: number): Promise<Model> {
  return singleFlight(`model:${designId}:${instanceId}`, async () => {
    const download = await makerWorld(() => downloadInstance(instanceId, { signal: timeLeft(until) }));
    // The title is a nicety: without it the file's own name is used.
    const design = await getDesign(designId, { signal: timeLeft(until) }).catch(() => null);
    const title = design?.title?.trim() || download.name.replace(/\.3mf$/i, "").trim() || `Model ${designId}`;
    return { bytes: fs.readFileSync(download.file), filename: threemfName(title), title };
  });
}

export function parseHandoff(body: unknown): HandoffInput {
  const { designId, instanceId, via, importMode } = (body ?? {}) as Record<string, unknown>;
  const invalid = (message: string) => new HandoffError(message, 400, "invalid_request");
  const id = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
  if (!id(designId) || !id(instanceId)) throw invalid("Send a positive designId and instanceId.");
  if (via !== undefined && via !== "printstash" && via !== "direct") throw invalid("The via field must be printstash or direct.");
  if (importMode !== undefined && !(IMPORT_MODES as readonly unknown[]).includes(importMode)) {
    throw invalid("The importMode field must be ask, objects or settings.");
  }
  return { designId, instanceId, via, importMode: importMode as ImportMode | undefined };
}

const MAKERWORLD_FAILURES = {
  login_required: [401, "Downloading needs your Bambu account. Log in in Settings."],
  token_expired: [401, "Bambu did not accept your login. Log in again in Settings."],
  captcha: [429, "Bambu asked for a captcha. Open makerworld.com in your browser, then retry in a few hours."],
  rate_limited: [429, "MakerWorld is rate limiting us. Wait a minute and retry."],
  not_found: [404, "Not found on MakerWorld."],
  upstream: [502, "MakerWorld could not deliver the file."],
} as const;

/** The status and body of a failed handoff: a fixed sentence and a code, never an internal message. */
export function handoffFailure(err: unknown): { status: number; body: Record<string, unknown> } {
  if (err instanceof RequestRejected) return { status: err.status, body: { error: err.message, code: err.code } };
  if (err instanceof HandoffError) return { status: err.status, body: { error: err.message, code: err.code, ...err.extra } };
  if (err instanceof MakerWorldError) {
    const [status, error] = MAKERWORLD_FAILURES[err.code];
    return { status, body: { error, code: err.code } };
  }
  console.error(err);
  return { status: 500, body: { error: "The handoff failed." } };
}
