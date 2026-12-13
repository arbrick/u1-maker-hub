import type { Settings } from "./store.ts";
import { localSlicer, slicerInstalled } from "./localSlicer.ts";

/** PancakeSlicer and PrintStash settings. An environment value wins over the stored one. */

export const IMPORT_MODES = ["ask", "objects", "settings"] as const;
export type ImportMode = (typeof IMPORT_MODES)[number];
export const DEFAULT_PANCAKE_PRINTER = "Snapmaker U1 (0.4 nozzle)";

const ENV_NAMES = {
  pancakeUrl: "PANCAKE_URL",
  pancakeToken: "PANCAKE_TOKEN",
  pancakePrinter: "PANCAKE_PRINTER",
  pancakeProcess: "PANCAKE_PROCESS",
  pancakeImportMode: "PANCAKE_IMPORT_MODE",
  printstashUrl: "PRINTSTASH_URL",
  printstashPublicUrl: "PRINTSTASH_PUBLIC_URL",
  printstashToken: "PRINTSTASH_TOKEN",
  printstashCollection: "PRINTSTASH_COLLECTION",
  hubPublicUrl: "HUB_PUBLIC_URL",
} as const;
export type IntegrationField = keyof typeof ENV_NAMES;

type Env = Record<string, string | undefined>;

const URL_FIELDS = ["pancakeUrl", "printstashUrl", "printstashPublicUrl", "hubPublicUrl"] as const;
const TEXT_FIELDS = ["pancakePrinter", "pancakeProcess", "printstashCollection"] as const;
const TOKENS = [
  { token: "pancakeToken", url: "pancakeUrl", boundTo: "pancakeTokenUrl" },
  { token: "printstashToken", url: "printstashUrl", boundTo: "printstashTokenUrl" },
] as const;

/** The base URL without a trailing slash, or "" when it is not a plain http(s) address. */
export function cleanUrl(value: string | undefined): string {
  try {
    const url = new URL(value?.trim() ?? "");
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) return "";
    return url.href.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

const fromEnv = (field: IntegrationField, env: Env) => env[ENV_NAMES[field]]?.trim() ?? "";

export function integrationConfig(settings: Settings, env: Env = process.env) {
  const value = (field: IntegrationField) => fromEnv(field, env) || settings[field]?.trim() || "";
  // A token is only used with the URL it belongs to: an env token never goes to a stored URL,
  // and a stored token never follows a URL that changed.
  const token = ({ token, url, boundTo }: (typeof TOKENS)[number]) => {
    if (fromEnv(token, env) && fromEnv(url, env)) return fromEnv(token, env);
    const current = cleanUrl(value(url));
    return current && settings[boundTo] === current ? (settings[token] ?? "") : "";
  };
  const mode = value("pancakeImportMode");
  const printstashUrl = cleanUrl(value("printstashUrl"));
  return {
    pancakeUrl: cleanUrl(value("pancakeUrl")),
    pancakeToken: token(TOKENS[0]),
    pancakePrinter: value("pancakePrinter") || DEFAULT_PANCAKE_PRINTER,
    pancakeProcess: value("pancakeProcess"),
    pancakeImportMode: (IMPORT_MODES as readonly string[]).includes(mode) ? (mode as ImportMode) : "objects",
    printstashUrl,
    printstashPublicUrl: cleanUrl(value("printstashPublicUrl")) || printstashUrl,
    printstashToken: token(TOKENS[1]),
    printstashCollection: value("printstashCollection"),
    hubPublicUrl: cleanUrl(value("hubPublicUrl")),
  };
}

/** The response of GET /api/integrations. */
export function integrationsState(settings: Settings, env: Env = process.env) {
  const c = integrationConfig(settings, env);
  const pancake = Boolean(c.pancakeUrl);
  const printstash = Boolean(c.printstashUrl && c.printstashCollection);
  return {
    slim: !slicerInstalled(),
    local_slicer: localSlicer(env),
    pancake: { configured: pancake, printer: pancake ? c.pancakePrinter : null, process: pancake && c.pancakeProcess ? c.pancakeProcess : null, import_mode: c.pancakeImportMode },
    printstash: { configured: printstash, public_url: printstash ? c.printstashPublicUrl : null },
  };
}
export type Integrations = ReturnType<typeof integrationsState>;

/** The integration part of the settings sent to the browser. */
export function publicIntegrations(settings: Settings, env: Env = process.env) {
  const c = integrationConfig(settings, env);
  const locked = (Object.keys(ENV_NAMES) as IntegrationField[]).filter(
    (f) => fromEnv(f, env) && !TOKENS.some((t) => t.token === f && !fromEnv(t.url, env)),
  );
  return {
    pancakeUrl: c.pancakeUrl,
    pancakeTokenSet: Boolean(c.pancakeToken),
    pancakePrinter: c.pancakePrinter,
    pancakeProcess: c.pancakeProcess,
    pancakeImportMode: c.pancakeImportMode,
    printstashUrl: c.printstashUrl,
    // Only what was set: an empty field follows the URL.
    printstashPublicUrl: cleanUrl(fromEnv("printstashPublicUrl", env) || settings.printstashPublicUrl),
    printstashTokenSet: Boolean(c.printstashToken),
    printstashCollection: c.printstashCollection,
    hubPublicUrl: c.hubPublicUrl,
    envLocked: locked,
  };
}

/**
 * The changes a PUT /api/settings body makes to the integration settings. Fields set by the environment
 * are left alone. An empty token keeps the saved one; null removes it.
 */
export function integrationPatch(body: Record<string, unknown>, current: Settings, env: Env = process.env): { patch: Partial<Settings> } | { error: string } {
  const patch: Partial<Settings> = {};
  const sent = (field: IntegrationField) => (typeof body[field] === "string" && !fromEnv(field, env) ? (body[field] as string).trim() : undefined);

  for (const field of URL_FIELDS) {
    const raw = sent(field);
    if (raw === undefined) continue;
    const url = cleanUrl(raw);
    if (raw && !url) return { error: "Use an address starting with http:// or https://." };
    patch[field] = url;
  }
  for (const field of TEXT_FIELDS) {
    const text = sent(field);
    if (text !== undefined) patch[field] = text.slice(0, 200);
  }
  const mode = sent("pancakeImportMode");
  if (mode !== undefined) {
    if (!(IMPORT_MODES as readonly string[]).includes(mode)) return { error: "The import mode is ask, objects or settings." };
    patch.pancakeImportMode = mode as ImportMode;
  }

  for (const { token, url, boundTo } of TOKENS) {
    const next = integrationConfig({ ...current, ...patch }, env)[url];
    const fresh = sent(token);
    const changed = patch[url] !== undefined && patch[url] !== cleanUrl(current[url]);
    if (fresh) {
      patch[token] = fresh;
      patch[boundTo] = next;
    } else if (changed || (body[token] === null && !(fromEnv(token, env) && fromEnv(url, env)))) {
      patch[token] = undefined;
      patch[boundTo] = undefined;
    }
  }

  if (patch.printstashUrl !== undefined || patch.printstashCollection !== undefined) {
    const next = integrationConfig({ ...current, ...patch }, env);
    if (next.printstashUrl && !next.printstashCollection) return { error: "PrintStash also needs a collection." };
  }
  return { patch };
}
