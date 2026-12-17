import type { Settings } from "./store.ts";
import type { JobStats } from "./jobs.ts";

// No server imports here: the Printer page uses these defaults and checks too.

/**
 * The U1 top cover ("purifier" in the firmware) has an exhaust fan and an inner fan, and reads the
 * enclosure temperature from the "cavity" sensor. Its COOL_CHAMBER mode (SET_PURIFIER_MODE MODE=1)
 * runs the exhaust fan at FAN_SPEED and speeds it up when the enclosure goes above DESIRE_TEMP.
 * The firmware's print_end and cancel_print macros set it back to idle.
 *
 * PLA softens around 55 to 60 °C, and a closed enclosure above about 38 °C lets heat creep up
 * the nozzle on long prints and clog it. So long, big prints get the exhaust fan.
 */
export type TopCoverSettings = {
  /** Turn on enclosure cooling when a print sent from the app is long and big. */
  autoCool: boolean;
  /** "Long": estimated print time, in minutes. */
  minMinutes: number;
  /** "Big": filament used, in grams. */
  minGrams: number;
  /** The exhaust fan speeds up above this enclosure temperature, °C. */
  targetTemp: number;
  /** Lowest exhaust fan speed while cooling, %. */
  fanSpeed: number;
  /** Pause the print when the enclosure stays above this, °C. 0 = never. */
  pauseAbove: number;
  /** How long the exhaust fan keeps running after the print, seconds. */
  afterPrint: number;
};

export const DEFAULT_TOP_COVER: TopCoverSettings = {
  autoCool: true,
  minMinutes: 60,
  minGrams: 50,
  targetTemp: 32,
  fanSpeed: 60,
  pauseAbove: 0,
  afterPrint: 180,
};

const LIMITS: Record<Exclude<keyof TopCoverSettings, "autoCool">, [number, number]> = {
  minMinutes: [0, 24 * 60],
  minGrams: [0, 5000],
  targetTemp: [20, 60],
  fanSpeed: [10, 100],
  pauseAbove: [0, 70],
  afterPrint: [0, 3600],
};

export function cleanTopCover(value: unknown): TopCoverSettings {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_TOP_COVER };
  if (typeof v.autoCool === "boolean") out.autoCool = v.autoCool;
  for (const [key, [min, max]] of Object.entries(LIMITS) as [keyof typeof LIMITS, [number, number]][]) {
    const n = Number(v[key]);
    if (v[key] !== undefined && v[key] !== null && v[key] !== "" && Number.isFinite(n)) out[key] = Math.max(min, Math.min(max, Math.round(n)));
  }
  return out;
}

export function topCoverSettings(settings: Pick<Settings, "topCover">) {
  return cleanTopCover(settings.topCover);
}

/** COOL_CHAMBER with the saved settings. The firmware always alarms a little above the target, so "never" is a high alarm. */
export function coolCommand(s: TopCoverSettings) {
  const alarm = s.pauseAbove > s.targetTemp ? s.pauseAbove : 90;
  return `SET_PURIFIER_MODE MODE=1 FAN_SPEED=${(s.fanSpeed / 100).toFixed(2)} DESIRE_TEMP=${s.targetTemp} ALARM_TEMP=${alarm} DELAY_OFF=${s.afterPrint}`;
}

export const IDLE_COMMAND = "SET_PURIFIER_MODE MODE=0";

/** Filaments that want a warm enclosure: cooling it makes them warp or crack. */
const HOT_FILAMENT = /\b(ABS|ASA|PC|PA\d*|PAHT|PA-CF|PPS|PPA|NYLON)\b/i;

/**
 * Whether a print should run with the enclosure cooled, and why (for the job log).
 * `presets` are the filament presets of the toolheads the print uses.
 */
export function autoCoolDecision(stats: JobStats, presets: string[], s: TopCoverSettings): { cool: boolean; reason: string } {
  if (!s.autoCool) return { cool: false, reason: "auto-cool is off" };
  const hot = presets.find((p) => HOT_FILAMENT.test(p));
  if (hot) return { cool: false, reason: `${hot} prints better warm` };
  if (stats.seconds == null || stats.grams == null) return { cool: false, reason: "no time or weight estimate" };
  const long = stats.seconds >= s.minMinutes * 60;
  const big = stats.grams >= s.minGrams;
  if (!long || !big) return { cool: false, reason: "short or small print" };
  return { cool: true, reason: `enclosure cooling on, above ${s.targetTemp} °C the fan speeds up` };
}
