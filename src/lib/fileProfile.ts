import type { PrintMode, PrintOptions } from "./slicer.ts";

/**
 * The print settings saved in a 3MF project (Bambu Studio, OrcaSlicer), in the app's terms. The upload page
 * starts from them, so a project prints as it was set up, and marks what the person changes by hand.
 * Pure: used on the server when a 3MF is read, and in the browser to describe values.
 */
export type FileProfile = {
  /** The options the file sets. Supports are kept apart, as the creator's supports (ProjectInfo.supports). */
  options: Partial<Omit<PrintOptions, "supports">>;
  /** The U1 preset closest to the file's layer height. */
  mode?: PrintMode;
  /** The file's layer height in mm. */
  layerHeight?: number;
  /** Settings in the file that the app cannot apply as they are, in plain words. */
  notes: string[];
  /** PROFILE_VERSION when read; an older profile is read again from the file. */
  version?: number;
};

/** Raised when the reader learns new settings, so 3MFs uploaded earlier are read again. */
export const PROFILE_VERSION = 2;

/** The layer height of each U1 preset a file can start on ("fast" has Standard's layers, so it is never picked). */
const PRESET_LAYERS: Partial<Record<PrintMode, number>> = { fine: 0.12, optimal: 0.16, standard: 0.2 };

const PATTERNS: PrintOptions["infillPattern"][] = ["gyroid", "grid", "crosshatch", "cubic", "lightning", "honeycomb"];
const SEAMS: PrintOptions["seam"][] = ["aligned", "back", "nearest", "random"];
const BRIMS: Record<string, PrintOptions["brim"]> = {
  no_brim: "none",
  auto_brim: "auto",
  outer_only: "always",
  inner_only: "always",
  outer_and_inner: "always",
  brim_ears: "always",
};

/** The first value of a key that is stored once, or once per extruder. */
function one(v: unknown): string | undefined {
  const x = Array.isArray(v) ? v[0] : v;
  return x == null || x === "" ? undefined : String(x);
}

/** Reads the print settings from the parsed Metadata/project_settings.config of a 3MF. */
export function profileFromSettings(settings: Record<string, unknown>): FileProfile {
  const options: FileProfile["options"] = {};
  const notes: string[] = [];

  const infill = one(settings.sparse_infill_density);
  if (infill != null && Number.isFinite(parseFloat(infill))) options.infillDensity = Math.max(0, Math.min(100, Math.round(parseFloat(infill))));

  const pattern = one(settings.sparse_infill_pattern);
  if (pattern && (PATTERNS as string[]).includes(pattern)) options.infillPattern = pattern as PrintOptions["infillPattern"];
  else if (pattern) notes.push(`The file's infill pattern (${pattern}) is not offered here, so your default is used.`);

  const walls = Number(one(settings.wall_loops));
  if (Number.isFinite(walls) && walls >= 1) options.wallLoops = Math.min(6, Math.round(walls));

  const brim = one(settings.brim_type);
  if (brim && BRIMS[brim]) options.brim = BRIMS[brim];

  const ironing = one(settings.ironing_type);
  if (ironing) options.ironing = ironing !== "no ironing";

  const seam = one(settings.seam_position);
  if (seam && (SEAMS as string[]).includes(seam)) options.seam = seam as PrintOptions["seam"];

  const foot = parseFloat(one(settings.elefant_foot_compensation) ?? "");
  if (Number.isFinite(foot) && foot >= 0) options.elephantFoot = Math.min(0.5, Math.round(foot * 100) / 100);

  const layer = parseFloat(one(settings.layer_height) ?? "");
  let mode: PrintMode | undefined;
  let layerHeight: number | undefined;
  if (Number.isFinite(layer) && layer > 0) {
    layerHeight = layer;
    // The closest U1 preset: Fine detail 0.12, Optimal 0.16, Standard 0.20 mm.
    const [preset, closest] = (Object.entries(PRESET_LAYERS) as [PrintMode, number][])
      .map(([m, h]) => [h, m] as const)
      .reduce((best, cur) => (Math.abs(cur[0] - layer) < Math.abs(best[0] - layer) ? cur : best));
    mode = closest;
    if (Math.abs(layer - preset) > 0.005) {
      notes.push(`The file uses ${layer} mm layers. The U1 presets have 0.12, 0.16 or 0.20 mm, so it starts on the closest one (${preset.toFixed(2)} mm).`);
    }
  }
  return { options, mode, layerHeight, notes, version: PROFILE_VERSION };
}

/** True when the profile sets nothing the page can use. */
export function isEmptyProfile(p: FileProfile | undefined | null): boolean {
  return !p || (Object.keys(p.options).length === 0 && !p.mode);
}

/** A value as shown next to a setting: "20%", "3 walls", "No brim"… */
export function describeOption<K extends keyof PrintOptions>(key: K, value: PrintOptions[K]): string {
  switch (key) {
    case "infillDensity":
      return `${value}%`;
    case "wallLoops":
      return `${value} wall${value === 1 ? "" : "s"}`;
    case "ironing":
    case "bedLeveling":
      return value ? "on" : "off";
    case "brim":
      return value === "none" ? "no brim" : String(value);
    case "elephantFoot":
      return value ? `${Number(value).toFixed(2)} mm` : "off";
    default:
      return String(value);
  }
}
