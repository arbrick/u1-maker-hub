import { BlockList, isIPv4, isIPv6 } from "node:net";
import { integrationConfig } from "./integrations.ts";
import { readSettings } from "./store.ts";

/** Guards for routes of an app without logins against requests forged by other websites. */

export class RequestRejected extends Error {
  constructor(message: string, public status: number, public code: "cross_site_request" | "invalid_request") {
    super(message);
  }
}

const local = new BlockList();
for (const [net, prefix] of [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["169.254.0.0", 16],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
] as const) {
  local.addSubnet(net, prefix, "ipv4");
}
local.addAddress("::1", "ipv6");
local.addSubnet("fc00::", 7, "ipv6");
local.addSubnet("fe80::", 10, "ipv6");

function parseHost(host: string, protocol = "http:"): URL | null {
  if (!host || /[\s/\\?#@]/.test(host)) return null;
  try {
    return new URL(`${protocol}//${host}`);
  } catch {
    return null;
  }
}

/** The DNS-rebinding guard: only names a public website cannot carry, or ones the owner listed. */
function allowedHost(hostname: string) {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (isIPv4(bare)) {
    if (local.check(bare, "ipv4")) return true;
  } else if (isIPv6(bare)) {
    if (local.check(bare, "ipv6")) return true;
  } else if (!hostname.includes(".") || hostname.endsWith(".local") || hostname.endsWith(".lan")) {
    return true;
  }
  const publicUrl = integrationConfig(readSettings()).hubPublicUrl;
  const listed = (process.env.HUB_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase());
  return (publicUrl !== "" && new URL(publicUrl).hostname === hostname) || listed.includes(hostname);
}

const crossSite = () => new RequestRejected("Cross-site requests are not allowed.", 403, "cross_site_request");

export function assertSameSite(req: Request, { json }: { json: boolean }) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw crossSite();

  const host = req.headers.get("host") ?? "";
  const origin = req.headers.get("origin");
  if (origin !== null) {
    const from = URL.canParse(origin) ? new URL(origin) : null;
    // Parsed with the origin's scheme, so a default port written out still matches.
    const to = from && parseHost(host, from.protocol);
    if (!from || !to || from.hostname !== to.hostname) throw crossSite();
    // A Host without a port (a proxy may drop it) leaves only the name to compare.
    if (/:\d+$/.test(host) && from.host !== to.host) throw crossSite();
  }

  const target = parseHost(host);
  if (!target || !allowedHost(target.hostname)) throw crossSite();

  const hasBody = Number(req.headers.get("content-length") ?? 0) > 0 || req.headers.has("transfer-encoding");
  const type = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (json && hasBody && type !== "application/json") {
    throw new RequestRejected("Send the request body as application/json.", 415, "invalid_request");
  }
}
