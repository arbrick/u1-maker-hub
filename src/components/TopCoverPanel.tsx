"use client";

import { useEffect, useState } from "react";
import type { PrinterStatus } from "@/lib/printer.ts";
import { cleanTopCover, DEFAULT_TOP_COVER, type TopCoverSettings } from "@/lib/topCover.ts";
import { api } from "@/lib/format";
import { Slider } from "./Slider";

const MODES = ["Idle", "Cooling the enclosure", "Preheating the enclosure", "Keeping the enclosure warm"];

/**
 * The U1 top cover: enclosure temperature, its exhaust and inner fans, and the auto-cool rule
 * that turns the exhaust fan on for long, big prints sent from this app.
 */
export function TopCoverPanel({
  status,
  pending,
  act,
  style,
}: {
  status: PrinterStatus;
  pending: string | null;
  act: (body: Record<string, unknown>) => Promise<void>;
  style?: React.CSSProperties;
}) {
  const cover = status.topCover;
  const temp = status.enclosureTemp;
  const [saved, setSaved] = useState<TopCoverSettings | null>(null);

  useEffect(() => {
    api<{ topCover?: unknown }>("/api/settings")
      .then((s) => setSaved(cleanTopCover(s.topCover)))
      .catch(() => setSaved({ ...DEFAULT_TOP_COVER }));
  }, []);

  if (!cover && temp == null) return null;
  const present = cover?.present ?? false;
  const cooling = cover?.mode === 1;
  const hot = temp != null && saved != null && temp >= saved.targetTemp + 4;

  return (
    <section className="panel" style={style}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h2 style={{ margin: 0 }}>Top cover</h2>
        {temp != null && (
          <span className={`badge ${hot ? "red" : ""}`} title="Enclosure temperature">
            {temp.toFixed(1)} °C inside
          </span>
        )}
      </div>

      {!present ? (
        <p className="small muted">The top cover is not detected. Fit it and its cable to control the enclosure fans.</p>
      ) : (
        <>
          <p className="small muted" style={{ margin: 0 }}>
            {MODES[cover!.mode] ?? "Unknown mode"}
            {cooling && cover!.targetTemp ? `: the exhaust fan speeds up above ${cover!.targetTemp} °C` : ""}
            {cover!.afterPrint ? ` · fans keep running ${Math.round(cover!.afterPrint / 60)} min after a print` : ""}
          </p>
          <button className="btn" disabled={!!pending} onClick={() => act({ action: "coverCool", on: !cooling })}>
            {cooling ? "Stop enclosure cooling" : "Cool the enclosure now"}
          </button>
          <Slider label="Exhaust fan" unit="%" min={0} max={100} step={10} value={Math.round(cover!.exhaust * 100)} disabled={!!pending} onCommit={(v) => act({ action: "coverFan", fan: "exhaust", value: v })} />
          <Slider label="Inner fan (filter)" unit="%" min={0} max={100} step={10} value={Math.round(cover!.inner * 100)} disabled={!!pending} onCommit={(v) => act({ action: "coverFan", fan: "inner", value: v })} />
          {cooling && <p className="small muted" style={{ margin: 0 }}>While cooling, the printer adjusts the exhaust fan itself.</p>}
        </>
      )}

      {saved && <AutoCoolForm saved={saved} onSaved={setSaved} />}
    </section>
  );
}

function AutoCoolForm({ saved, onSaved }: { saved: TopCoverSettings; onSaved: (s: TopCoverSettings) => void }) {
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = (patch: Partial<TopCoverSettings>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setNote(null);
  };

  const save = async (value: TopCoverSettings) => {
    setBusy(true);
    try {
      const r = await api<{ topCover?: unknown }>("/api/settings", { method: "PUT", body: JSON.stringify({ topCover: value }) });
      const next = cleanTopCover(r.topCover);
      onSaved(next);
      setDraft(next);
      setNote({ text: "Saved. It applies to the next print you send." });
    } catch (e) {
      setNote({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const number = (key: keyof Omit<TopCoverSettings, "autoCool">, label: string, unit: string, hint?: string) => (
    <div className="field" style={{ flex: "1 1 130px" }}>
      <label className="label" htmlFor={`cover-${key}`}>
        {label}
      </label>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <input
          id={`cover-${key}`}
          className="input"
          type="number"
          inputMode="numeric"
          value={draft[key]}
          onChange={(e) => set({ [key]: e.target.value === "" ? 0 : Number(e.target.value) })}
          style={{ width: 90 }}
        />
        <span className="small muted">{unit}</span>
      </div>
      {hint && <span className="small muted">{hint}</span>}
    </div>
  );

  return (
    <details style={{ borderTop: "1px solid var(--line, #E5E7EB)", paddingTop: 12 }} open={draft.autoCool && dirty ? true : undefined}>
      <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14 }}>
        Auto-cool for long prints · {saved.autoCool ? `on, over ${saved.minMinutes} min and ${saved.minGrams} g` : "off"}
      </summary>
      <form
        style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          void save(draft);
        }}
      >
        <p className="small muted" style={{ margin: 0 }}>
          A closed enclosure heats up on long prints. Above about 38 °C, PLA can soften in the nozzle and clog it. When a print you send is long and big, the
          exhaust fan runs from the start, and speeds up when the enclosure goes above the target. ABS, ASA, PC and nylon prints are skipped: they need warmth.
        </p>
        <label className="switch" style={{ justifyContent: "space-between", fontWeight: 500 }}>
          Turn on for long, big prints
          <input type="checkbox" role="switch" checked={draft.autoCool} onChange={(e) => set({ autoCool: e.target.checked })} />
        </label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {number("minMinutes", "Longer than", "min")}
          {number("minGrams", "Using at least", "g")}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {number("targetTemp", "Keep enclosure under", "°C")}
          {number("fanSpeed", "Lowest fan speed", "%")}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {number("afterPrint", "Fan after the print", "s")}
          {number("pauseAbove", "Pause the print above", "°C", "0 = never pause")}
        </div>
        {note && <div className={`notice ${note.error ? "error" : "ok"}`}>{note.text}</div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-primary" disabled={busy || !dirty}>
            {busy ? "Saving…" : "Save"}
          </button>
          <button type="button" className="btn" disabled={busy || JSON.stringify(saved) === JSON.stringify(DEFAULT_TOP_COVER)} onClick={() => void save({ ...DEFAULT_TOP_COVER })}>
            Reset
          </button>
        </div>
      </form>
    </details>
  );
}
