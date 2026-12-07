import fs from "node:fs";
import path from "node:path";
import { PROFILE_ROOT, SLICER_BIN } from "./profiles.ts";

export type LocalSlicer = { enabled: boolean; reason?: "no_slicer_binary" | "mode_off" };

function binaryFound(bin: string) {
  // A bare command name is looked up on the PATH, as spawn does.
  const candidates = bin.includes(path.sep) ? [bin] : (process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, bin));
  return candidates.some((file) => fs.existsSync(file));
}

/** Whether the OrcaSlicer binary and the Snapmaker profiles are both present. */
export function slicerInstalled(bin = SLICER_BIN, profiles = PROFILE_ROOT) {
  return binaryFound(bin) && ["machine", "process", "filament"].every((kind) => fs.existsSync(path.join(profiles, "Snapmaker", kind)));
}

/** HUB_LOCAL_SLICER=off turns local slicing off; otherwise (auto) it is on when OrcaSlicer is installed. */
export function localSlicer(env: Record<string, string | undefined> = process.env, installed = slicerInstalled()): LocalSlicer {
  if (env.HUB_LOCAL_SLICER?.trim().toLowerCase() === "off") return { enabled: false, reason: "mode_off" };
  return installed ? { enabled: true } : { enabled: false, reason: "no_slicer_binary" };
}
