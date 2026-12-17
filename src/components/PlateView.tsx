"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { Job, QueueAction } from "@/lib/jobs.ts";
import type { PlateChange, PlateEntry } from "@/lib/plate.ts";
import type { PrintOptions, ToolLoad } from "@/lib/slicer.ts";
import { api, duration, euros, inkFor, mwImage, slicedPrice } from "@/lib/format";
import { footprint, MAX_BEDS, multiTool, packBeds } from "@/lib/packing";
import { loadPreviewMesh, loadUploadMesh, meshBox, type MeshData } from "@/lib/previewMesh";
import { usePlate } from "@/lib/usePlate";
import { BedViewer, type BedPart, type FacePick } from "./BedViewer";
import { layFaceFlat, OrientControls } from "./OrientControls";
import { JobProgress, PresetPicker, shortPreset, type Mode } from "./PrintSetup";
import { PrintOptionsPanel, savePrintDefaults } from "./PrintOptions";
import { ReadToolsButton } from "./ReadToolsButton";
import { useCreatorSupports, useSupportsOption } from "@/lib/useCreatorSupports";
import { DownloadIcon, LayersIcon, SendIcon } from "./Icons";

/** Browser storage key for the last plate job and the setup it was sliced from. */
const LAST_JOB = "u1.plate.lastJob";
/** Browser storage key for the "Reduce plate count" switch. */
const COMPACT = "u1.plate.compact";

type Props = {
  settings: { loggedIn: boolean; printerConfigured: boolean; tools: ToolLoad[] };
  modes: Mode[];
  defaults: PrintOptions;
  localSlicer: boolean;
};

/** Several models printed together: the list, the packed layout on the U1 bed, and the print buttons. */
export function PlateView({ settings: initialSettings, modes, defaults: initialDefaults, localSlicer }: Props) {
  const { entries, ready, update, remove, clear } = usePlate();
  /** Toolheads can be re-read from the printer here; everything below uses this copy. */
  const [tools, setTools] = useState<ToolLoad[]>(initialSettings.tools);
  const settings = { ...initialSettings, tools };
  const [defaults, setDefaults] = useState<PrintOptions>(initialDefaults);
  const [meshes, setMeshes] = useState<Record<string, MeshData>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mode, setMode] = useState(modes[0]?.key ?? "fast");
  const [baseOptions, setOptions] = useState<PrintOptions>(defaults);
  // Supports are on when any model's creator used them, until the person picks a value.
  const creatorSupports = useCreatorSupports(
    // Uploads have no MakerWorld profile to read the creator's supports from.
    entries.filter((e) => !e.uploadId).map((e) => e.instanceId),
    settings.loggedIn,
  );
  const supportsOption = useSupportsOption(baseOptions, setOptions, creatorSupports, defaults);
  const options = supportsOption.value;
  const [job, setJob] = useState<Job | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** The U1 plate shown in the layout preview (1-based). */
  const [viewBed, setViewBed] = useState(1);
  /** Off: each model keeps its own U1 plates. On: models are packed together on as few plates as possible. */
  const [compact, setCompactState] = useState(false);
  useEffect(() => {
    try {
      // Read after mount: the server render cannot see browser storage.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCompactState(localStorage.getItem(COMPACT) === "1");
    } catch {
      /* no storage */
    }
  }, []);
  const setCompact = (on: boolean) => {
    setCompactState(on);
    setViewBed(1);
    try {
      localStorage.setItem(COMPACT, on ? "1" : "0");
    } catch {
      /* no storage */
    }
  };
  /** The model whose next clicked face is laid on the bed. */
  const [pickingId, setPickingId] = useState<string | null>(null);

  const meshKey = (e: PlateEntry) => (e.uploadId ? `upload:${e.uploadId}:${e.plate}` : `${e.instanceId}:${e.plate}`);

  // The geometry of every model, for the preview and to know how much room each one takes.
  // MakerWorld models need the Bambu login to download; uploads are already here.
  useEffect(() => {
    let alive = true;
    for (const e of entries) {
      if (!e.uploadId && !settings.loggedIn) continue;
      const key = meshKey(e);
      (e.uploadId ? loadUploadMesh(e.uploadId, e.plate) : loadPreviewMesh(e.instanceId, e.plate))
        .then((m) => alive && setMeshes((prev) => (prev[key] ? prev : { ...prev, [key]: m })))
        .catch((err) => alive && setErrors((prev) => ({ ...prev, [key]: (err as Error).message })));
    }
    return () => {
      alive = false;
    };
  }, [entries, settings.loggedIn]);

  useEffect(() => {
    if (!job || job.status !== "running") return;
    const t = setInterval(async () => {
      try {
        setJob(await api<Job>(`/api/jobs/${job.id}`));
      } catch {
        /* keep polling */
      }
    }, 1000);
    return () => clearInterval(t);
  }, [job]);

  // Same packing as the server, in the same order: each entry, then each of its copies.
  const layout = useMemo(() => {
    const copies = entries.flatMap((e) => Array.from({ length: Math.max(1, e.copies) }, (_, c) => ({ e, c })));
    if (!copies.length || copies.some(({ e }) => !meshes[meshKey(e)])) return null;
    // Each model gets its own U1 plates and only its copies share one, unless the plates are compacted.
    const places = packBeds(
      copies.map(({ e }) => {
        const [w, d] = footprint(meshBox(meshes[meshKey(e)], e.orient), e.size / 100, e.rotation);
        return { w, d, bed: e.bed, group: compact ? 0 : entries.indexOf(e), tower: multiTool(e.filamentToTool) };
      }),
    );
    const beds: BedPart[][] = Array.from({ length: Math.max(0, ...places.map((p) => p?.bed ?? 0)) }, () => []);
    const bedsOf: Record<string, number[]> = {};
    copies.forEach(({ e, c }, i) => {
      const place = places[i];
      if (!place) return;
      beds[place.bed - 1].push({
        key: `${e.id}:${c}`,
        mesh: meshes[meshKey(e)],
        x: place.x,
        y: place.y,
        scale: e.size / 100,
        rotation: e.rotation,
        orient: e.orient,
        colors: filamentColors(e, meshes[meshKey(e)], tools),
      });
      bedsOf[e.id] = [...new Set([...(bedsOf[e.id] ?? []), place.bed])].sort((a, b) => a - b);
    });
    const missing = [...new Set(copies.filter((_, i) => !places[i]).map(({ e }) => e.title))];
    return { beds, bedsOf, missing, objects: copies.length };
  }, [entries, meshes, tools, compact]);

  const bedCount = layout?.beds.length ?? 0;
  const shownBed = Math.min(viewBed, Math.max(1, bedCount));

  /** Takes a U1 plate off: models only on it are removed, models spread over several plates lose the copies on it. */
  const removeBed = async (bed: number) => {
    if (!layout) return;
    const onBed = new Map<string, number>();
    for (const part of layout.beds[bed - 1] ?? []) {
      const id = part.key.slice(0, part.key.lastIndexOf(":"));
      onBed.set(id, (onBed.get(id) ?? 0) + 1);
    }
    const names = entries.filter((e) => onBed.has(e.id)).map((e) => e.title);
    if (!window.confirm(`Remove plate ${bed}? This takes off: ${[...new Set(names)].join(", ")}. Slice again afterwards.`)) return;
    for (const e of entries) {
      const n = onBed.get(e.id);
      if (!n) continue;
      // One after the other, so each server answer includes the change before it.
      if (n >= Math.max(1, e.copies)) await remove(e.id);
      else await update(e.id, { copies: e.copies - n });
    }
    setViewBed(Math.max(1, bed - 1));
  };

  // Copies are keyed "<entry id>:<copy>"; a click on any copy of the model being oriented lays that face down.
  const pick: FacePick | null = useMemo(() => {
    const entry = entries.find((e) => e.id === pickingId);
    if (!entry) return null;
    return {
      accepts: (key) => key.startsWith(`${entry.id}:`),
      onPick: (_key, normal) => {
        update(entry.id, { orient: layFaceFlat(entry.orient, normal) ?? null });
        setPickingId(null);
      },
    };
  }, [entries, pickingId, update]);

  // What the last slice was made from: changing the plate or a setting afterwards means the G-code no longer matches.
  const setupKey = JSON.stringify([mode, options, entries, tools.map((t) => t.preset), compact]);
  const [slicedKey, setSlicedKey] = useState<string | null>(null);

  // A multi-plate print takes hours: the last plate job comes back after a reload, with its queue.
  useEffect(() => {
    let saved: { id: string; key: string } | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(LAST_JOB) ?? "null");
    } catch {
      /* no storage */
    }
    if (!saved?.id) return;
    api<Job>(`/api/jobs/${saved.id}`)
      .then((j) => {
        setJob((cur) => cur ?? j);
        setSlicedKey((cur) => cur ?? saved!.key);
      })
      .catch(() => {});
  }, []);

  // Slicing never prints: each plate is sent with its own button once sliced.
  const slice = async () => {
    setSubmitError(null);
    try {
      setSlicedKey(setupKey);
      const created = await api<Job>("/api/plate/print", { method: "POST", body: JSON.stringify({ mode, options, send: false, compact }) });
      try {
        localStorage.setItem(LAST_JOB, JSON.stringify({ id: created.id, key: setupKey }));
      } catch {
        /* no storage: the job is only lost on reload */
      }
      setJob(created);
    } catch (e) {
      setSubmitError((e as Error).message);
    }
  };

  const queue = async (action: QueueAction, plate?: number) => {
    if (!job) return;
    setSubmitError(null);
    try {
      setJob(await api<Job>(`/api/jobs/${job.id}/queue`, { method: "POST", body: JSON.stringify({ action, plate }) }));
    } catch (e) {
      setSubmitError((e as Error).message);
    }
  };

  const sendExisting = async (plate = 1) => {
    if (!job) return;
    setSubmitError(null);
    try {
      setJob(await api<Job>(`/api/jobs/${job.id}/send`, { method: "POST", body: JSON.stringify({ plate }) }));
    } catch (e) {
      setSubmitError((e as Error).message);
    }
  };

  if (!ready) return <main className="container muted">Loading the plate…</main>;

  if (!entries.length) {
    return (
      <main className="container">
        <section className="panel" style={{ maxWidth: 560 }}>
          <h1 style={{ margin: 0, fontSize: 22 }}>The plate is empty</h1>
          <p className="muted" style={{ lineHeight: 1.5 }}>
            Print several models at once: open a model, pick its profile, size and colours, then press <strong>Add to plate</strong>. Everything you add here is placed
            together on the U1 bed. When it does not fit on one plate, the rest goes on a second plate, printed after the first.
          </p>
          <Link className="btn btn-primary" href="/" style={{ alignSelf: "flex-start" }}>
            Find models
          </Link>
        </section>
        {job && (
          <section className="panel" style={{ maxWidth: 560, marginTop: 16 }}>
            <JobProgress job={job} onSend={sendExisting} printerConfigured={settings.printerConfigured} tools={settings.tools} />
          </section>
        )}
      </main>
    );
  }

  const busy = job?.status === "running";
  const loading = entries.some((e) => !meshes[meshKey(e)] && !errors[meshKey(e)]);
  const fits = layout !== null && layout.missing.length === 0;
  const hasGcode = (job?.files.gcode.length ?? 0) > 0;
  const sliced = hasGcode && !busy;
  const sending = hasGcode && busy;
  const stale = sliced && slicedKey !== setupKey;
  const multi = (job?.plates?.length ?? 0) > 1;
  const sent = job?.steps.find((s) => s.key === "upload")?.state === "done";
  const canSend = sliced && !stale && !sent && settings.printerConfigured;

  return (
    <main className="container" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <h1 style={{ margin: 0, fontSize: 24 }}>Plate</h1>
          <span className="muted small">
            {entries.length} model{entries.length > 1 ? "s" : ""} · {entries.reduce((n, e) => n + e.copies, 0)} object
            {entries.reduce((n, e) => n + e.copies, 0) > 1 ? "s" : ""}
          </span>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => window.confirm("Remove every model from the plate?") && clear()}>
          Clear plate
        </button>
      </section>

      <div className="two-col">
        <section className="col-main">
          <section className="panel" style={{ order: 2 }} aria-labelledby="layout-title">
            <h2 id="layout-title">{bedCount > 1 ? `Layout on ${bedCount} U1 plates` : "Layout on the U1 bed"}</h2>
            {bedCount > 1 && (
              <div className="bed-tabs" role="tablist" aria-label="U1 plates">
                {layout!.beds.map((parts, i) => (
                  <button key={i} type="button" role="tab" aria-selected={shownBed === i + 1} onClick={() => setViewBed(i + 1)}>
                    Plate {i + 1}
                    <small>
                      {parts.length} object{parts.length > 1 ? "s" : ""}
                    </small>
                  </button>
                ))}
              </div>
            )}
            {!settings.loggedIn && entries.some((e) => !e.uploadId) ? (
              <div className="notice">
                Placing models needs their 3MF files. <Link href="/settings">Log in with your Bambu account</Link>.
              </div>
            ) : loading || !layout ? (
              <div className="preview-box muted small">Loading the models…</div>
            ) : (
              <BedViewer parts={layout.beds[shownBed - 1] ?? []} pick={pick} />
            )}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
              {entries.length > 1 && (
                <label className="switch small" title="Pack the models together on as few U1 plates as possible. Off: each model keeps its own plates.">
                  <input type="checkbox" role="switch" checked={compact} disabled={busy} onChange={(e) => setCompact(e.target.checked)} />
                  {compact ? "Reduce plate count: on, models share plates" : "Reduce plate count: off, one model per plate"}
                </label>
              )}
              {bedCount > 1 && layout && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => removeBed(shownBed)}>
                  Remove plate {shownBed} of {bedCount}
                </button>
              )}
            </div>
            {pick && (
              <div className="notice">
                Click the face of <strong>{entries.find((e) => e.id === pickingId)?.title}</strong> that should touch the bed.{" "}
                {bedCount > 1 && "If it is on another U1 plate, open that plate's tab first. "}
                <button type="button" className="btn btn-sm" onClick={() => setPickingId(null)}>
                  Cancel
                </button>
              </div>
            )}
            {Object.keys(errors).length > 0 && <div className="notice error">Some models could not be loaded: {Object.values(errors)[0]}</div>}
            {layout && layout.missing.length > 0 && (
              <div className="notice error">Too big for the U1 bed: {layout.missing.join(", ")}. Make these models smaller or rotate them.</div>
            )}
            {fits && (
              <p className="small muted" style={{ margin: 0 }}>
                {layout.objects} object{layout.objects > 1 ? "s" : ""} placed automatically, front to back, keeping the back-left corner free for the prime tower.
                {bedCount > 1 &&
                  (compact
                    ? " Models share plates to use as few as possible; each plate is a separate print."
                    : " Each model gets its own plate, shared only with its copies; each plate is a separate print. Turn on Reduce plate count to pack them together.")}{" "}
                Colours show the toolhead each model colour prints with; change them on each model.
              </p>
            )}
          </section>

          {localSlicer && (
            <div style={{ order: 4 }}>
              <PrintOptionsPanel
                value={options}
                defaults={supportsOption.defaults}
                onChange={supportsOption.onChange}
                creatorSupports={creatorSupports}
                onSaveDefaults={async (v) => setDefaults(await savePrintDefaults(v, defaults, creatorSupports))}
              />
            </div>
          )}
        </section>

        <aside className="col-side">
          <section className="panel" style={{ order: 1 }} aria-label="Models on the plate">
            {entries.map((e) => (
              <PlateRow
                key={e.id}
                entry={e}
                mesh={meshes[meshKey(e)]}
                tools={settings.tools}
                beds={bedCount}
                placedOn={layout?.bedsOf[e.id] ?? []}
                onChange={(c) => update(e.id, c)}
                onRemove={() => remove(e.id)}
                picking={pickingId === e.id}
                onPicking={(on) => setPickingId(on ? e.id : null)}
              />
            ))}
            <Link className="small" href="/">
              + Add another model
            </Link>
            {settings.printerConfigured && <ReadToolsButton onTools={setTools} />}
          </section>

          {localSlicer && (
            <section className="panel" style={{ order: 3 }}>
              <PresetPicker modes={modes} value={mode} onChange={setMode} />
            </section>
          )}

          {localSlicer ? (
            <section className="panel" style={{ order: 5 }}>
              <button type="button" className={`btn btn-lg${sliced && !stale ? "" : " btn-primary"}`} disabled={busy || !fits} onClick={slice}>
                <LayersIcon size={20} /> {busy && !sending ? "Slicing…" : sliced || sending ? "Slice again" : bedCount > 1 ? `Slice ${bedCount} plates` : "Slice plate"}
              </button>
              {/* A multi-plate job has a send button per plate below, so a plate is always sent on purpose. */}
              {!multi && (
                <button type="button" className={`btn btn-lg${canSend || sending ? " btn-primary" : ""}`} disabled={!canSend || busy} onClick={() => sendExisting(1)}>
                  <SendIcon size={20} /> {sending ? "Sending…" : sent ? "Sent to printer" : "Send to printer"}
                </button>
              )}
              {!sliced && !busy && settings.printerConfigured && (
                <p className="small muted" style={{ margin: 0 }}>
                  Slice first to check the time, filament and layers. Nothing is printed until you press Send.
                </p>
              )}
              {bedCount > 1 && <p className="small muted">The U1 prints one plate at a time. Print them all in order, or one by one, once the bed is cleared.</p>}
              {stale && (
                <p className="small muted" style={{ margin: 0 }}>
                  You changed the plate or its settings since slicing. Slice again to send this version.
                </p>
              )}
              {!settings.printerConfigured && (
                <p className="small muted">
                  To print directly, add your printer address in <Link href="/settings">Settings</Link>. You can still slice and download.
                </p>
              )}
              {submitError && <div className="notice error">{submitError}</div>}
              {job && <JobProgress job={job} printerConfigured={settings.printerConfigured} tools={tools} />}
              {job && multi && settings.printerConfigured && (
                <PlateQueue job={job} busy={busy} stale={stale && !job.queue?.active} onAction={queue} />
              )}
              {job && multi && (
                <JobPlates job={job} busy={busy || stale} printerConfigured={settings.printerConfigured} tools={tools} onSend={sendExisting} onSkip={(p, skip) => queue(skip ? "skip" : "unskip", p)} />
              )}
            </section>
          ) : (
            <div className="notice" style={{ order: 5 }}>Local slicing is disabled.</div>
          )}
        </aside>
      </div>
    </main>
  );
}

type QueuePrinter = { online?: boolean; state?: string; filename?: string; progress?: number; error?: string };

/** The plate the queue prints after `after`, leaving out skipped plates; null when none is left. */
function nextPlate(job: Job, after: number): number | null {
  const skipped = new Set(job.queue?.skipped ?? []);
  for (let p = after + 1; p <= (job.plates?.length ?? 0); p++) if (!skipped.has(p)) return p;
  return null;
}

/**
 * Prints every plate in order. Each plate starts only when you press Continue, after the one
 * before has finished and the bed is cleared. Watches the printer to say where the queue is.
 */
function PlateQueue({ job, busy, stale, onAction }: { job: Job; busy: boolean; stale: boolean; onAction: (a: QueueAction) => void }) {
  const q = job.queue;
  const count = job.plates!.length;
  const left = count - (q?.skipped?.length ?? 0);
  const [printer, setPrinter] = useState<QueuePrinter | null>(null);
  const active = Boolean(q?.active);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    const poll = async () => {
      try {
        const s = await api<QueuePrinter>("/api/printer/status");
        if (alive) setPrinter(s);
      } catch {
        /* keep the last state */
      }
    };
    void poll();
    const t = setInterval(poll, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [active]);

  if (!q?.active) {
    return (
      <div className="queue-box">
        <button type="button" className="btn btn-lg btn-primary" disabled={busy || stale || left === 0} onClick={() => onAction("start")}>
          <SendIcon size={20} /> Print {left === count ? `all ${count}` : `${left} of ${count}`} plates in order
        </button>
        <p className="small muted" style={{ margin: 0 }}>
          Plate {nextPlate(job, 0) ?? 1} starts now. When a plate is done, clear the bed and press <strong>Continue</strong> to start the next one. Skip a plate below
          to leave it out.
        </p>
      </div>
    );
  }

  const current = job.plates![q.plate - 1];
  const name = current?.remoteName ?? "";
  // The printer keeps the file name after a print ends, so this tells the current plate from the one before.
  const isCurrent = Boolean(name) && (printer?.filename ?? "").endsWith(name.split("/").pop()!);
  const running = printer?.state === "printing" || printer?.state === "paused";
  const printing = q.sent && running && isCurrent;
  const otherPrint = q.sent && running && !isCurrent;
  const notStarted = q.sent && !running && !isCurrent;
  const failed = !q.sent && !busy && job.status === "error";
  const next = nextPlate(job, q.plate);
  const last = next === null;
  const finishedState = printer?.state === "cancelled" ? "was cancelled" : printer?.state === "error" ? "stopped with an error" : "is done";

  let text: React.ReactNode;
  let action: React.ReactNode = null;
  if (!q.sent && busy) text = `Sending plate ${q.plate} of ${count}…`;
  else if (failed) {
    text = `Plate ${q.plate} of ${count} did not start.`;
    action = (
      <button type="button" className="btn btn-primary" onClick={() => onAction("continue")}>
        Try plate {q.plate} again
      </button>
    );
  } else if (printing) {
    text = `Printing plate ${q.plate} of ${count}${printer?.state === "paused" ? " (paused)" : ""} · ${Math.round((printer?.progress ?? 0) * 100)}%`;
  } else if (otherPrint) {
    text = last ? "The U1 is printing something else." : `The U1 is printing something else. Plate ${next} waits for it to finish.`;
  } else if (!printer) {
    text = `Plate ${q.plate} of ${count} sent. Checking the printer…`;
  } else if (printer.online === false) {
    text = `Plate ${q.plate} of ${count} sent. The printer does not answer: ${printer.error ?? "offline"}.`;
  } else if (notStarted) {
    text = `Plate ${q.plate} of ${count} sent. Waiting for the U1 to start it…`;
  } else if (last) {
    text = `Plate ${q.plate} of ${count} ${finishedState}. No plate is left in the queue.`;
    action = (
      <button type="button" className="btn" onClick={() => onAction("stop")}>
        Done
      </button>
    );
  } else {
    text = (
      <>
        Plate {q.plate} of {count} {finishedState}. Clear the bed, then press <strong>Continue</strong> to print plate {next}.
      </>
    );
    action = (
      <button type="button" className="btn btn-lg btn-primary" onClick={() => onAction("continue")}>
        <SendIcon size={20} /> Continue: print plate {next}
      </button>
    );
  }

  return (
    <div className="queue-box" role="status">
      <strong>Print queue</strong>
      <span className="small">{text}</span>
      {action}
      {!last && (
        <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => window.confirm("Stop the queue? The plate printing now keeps printing.") && onAction("stop")}>
          Stop the queue
        </button>
      )}
    </div>
  );
}

/** The U1 plates of a sliced multi-plate job: estimates, downloads and a print button for each. */
function JobPlates({
  job,
  busy,
  printerConfigured,
  tools,
  onSend,
  onSkip,
}: {
  job: Job;
  busy: boolean;
  printerConfigured: boolean;
  tools: ToolLoad[];
  onSend: (plate: number) => void;
  onSkip: (plate: number, skip: boolean) => void;
}) {
  const skipped = new Set(job.queue?.skipped ?? []);
  const q = job.queue;
  return (
    <ol className="job-plates" aria-label="U1 plates">
      {job.plates!.map((p, i) => {
        const n = i + 1;
        const isSkipped = skipped.has(n);
        // Plates the running queue has already printed cannot be skipped any more.
        const done = Boolean(q?.active && (n < q.plate || (n === q.plate && q.sent)));
        return (
        <li key={i} style={isSkipped ? { opacity: 0.55 } : undefined}>
          <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <strong>
              Plate {n}
              {isSkipped ? " · skipped" : ""}
            </strong>
            <span className="small muted">
              {duration(p.stats.seconds)} · {p.stats.grams != null ? `${p.stats.grams.toFixed(1)} g` : "—"} · {euros(slicedPrice(p.stats, job.filamentToTool, tools))}
              {p.remoteName ? " · sent" : ""}
            </span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
            {!done && (
              <button type="button" className="btn btn-sm" disabled={busy && !q?.active} onClick={() => onSkip(n, !isSkipped)} aria-label={`${isSkipped ? "Keep" : "Skip"} plate ${n}`}>
                {isSkipped ? "Keep" : "Skip"}
              </button>
            )}
            <a className="btn btn-sm" href={`/api/jobs/${job.id}/file?kind=gcode&plate=${i + 1}`} aria-label={`Download plate ${i + 1} G-code`}>
              <DownloadIcon size={14} /> G-code
            </a>
            {/* While the queue runs, plates start with Continue only, so two prints are never mixed up. */}
            {!q?.active && (
              <button type="button" className={`btn btn-sm${p.remoteName ? "" : " btn-primary"}`} disabled={busy || !printerConfigured} onClick={() => onSend(n)}>
                <SendIcon size={14} /> {p.remoteName ? "Print again" : `Print plate ${n}`}
              </button>
            )}
          </div>
        </li>
        );
      })}
    </ol>
  );
}

function PlateRow({
  entry,
  mesh,
  tools,
  beds,
  placedOn,
  onChange,
  onRemove,
  picking,
  onPicking,
}: {
  entry: PlateEntry;
  mesh?: MeshData;
  tools: ToolLoad[];
  /** Number of U1 plates the layout uses. */
  beds: number;
  /** The U1 plates this model's copies landed on. */
  placedOn: number[];
  onChange: (c: PlateChange) => void;
  onRemove: () => void;
  /** Whether a click in the layout lays a face of this model on the bed. */
  picking: boolean;
  onPicking: (on: boolean) => void;
}) {
  // Offer every plate in use, one more for starting a new plate, and the pinned one if it was renumbered away.
  const bedChoices = Math.min(MAX_BEDS, Math.max(beds + 1, entry.bed ?? 0, 2));
  const [draft, setDraft] = useState<string | null>(null);
  const dims = mesh ? footprint(meshBox(mesh, entry.orient), entry.size / 100, entry.rotation) : null;
  const filaments = usedFilaments(entry, mesh);
  const setTool = (filament: number, tool: number) => {
    const next = Array.from({ length: Math.max(entry.filamentToTool.length, filament) }, (_, i) => entry.filamentToTool[i] ?? 0);
    next[filament - 1] = tool;
    onChange({ filamentToTool: next });
  };
  const commitSize = () => {
    if (draft === null) return;
    const n = Math.round(Number(draft));
    if (Number.isFinite(n) && n >= 10 && n <= 300 && n !== entry.size) onChange({ size: n });
    setDraft(null);
  };
  return (
    <div className="plate-row">
      <div style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {entry.cover ? <img src={mwImage(entry.cover, 120)} width={56} height={56} alt="" className="plate-thumb" referrerPolicy="no-referrer" /> : <span className="plate-thumb" />}
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
          <Link
            href={entry.uploadId ? `/upload?id=${entry.uploadId}` : `/model/${entry.designId}`}
            style={{ fontWeight: 600, fontSize: 14, color: "var(--text)" }}
            className="ellipsis"
          >
            {entry.title}
          </Link>
          <span className="small muted ellipsis">
            {entry.profile}
            {entry.plate > 1 ? ` · plate ${entry.plate}` : ""}
          </span>
          {dims && (
            <span className="small muted">
              {dims[0].toFixed(0)} × {dims[1].toFixed(0)} × {dims[2].toFixed(0)} mm
            </span>
          )}
        </div>
        <button type="button" className="btn btn-sm" onClick={onRemove} aria-label={`Remove ${entry.title}`}>
          Remove
        </button>
      </div>
      <div className="plate-colors" role="group" aria-label={`Colours of ${entry.title}`}>
        {filaments.map((f) => {
          const tool = entry.filamentToTool[f - 1] ?? 0;
          const color = tools[tool]?.color ?? "#9CA3AF";
          const label = filaments.length > 1 || f > 1 ? `Colour ${f}` : "Colour";
          return (
            <label key={f} className="plate-color">
              <span className="tool-chip" style={{ width: 28, height: 28, fontSize: 11, background: color, color: inkFor(color) }} aria-hidden>
                T{tool + 1}
              </span>
              <span className="small muted">{label}</span>
              <select className="select select-sm" style={{ borderColor: color }} value={tool} onChange={(e) => setTool(f, Number(e.target.value))} aria-label={`Toolhead for ${label.toLowerCase()} of ${entry.title}`}>
                {tools.map((t, i) => (
                  <option key={i} value={i}>
                    T{i + 1} · {shortPreset(t.preset)}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
      <div className="plate-controls">
        <div className="stepper" role="group" aria-label="Copies">
          <button type="button" onClick={() => onChange({ copies: entry.copies - 1 })} disabled={entry.copies <= 1} aria-label="One copy less">
            −
          </button>
          <span>
            {entry.copies} cop{entry.copies > 1 ? "ies" : "y"}
          </span>
          <button type="button" onClick={() => onChange({ copies: entry.copies + 1 })} disabled={entry.copies >= 20} aria-label="One copy more">
            +
          </button>
        </div>
        <label className="size-input">
          <input
            type="number"
            inputMode="numeric"
            min={10}
            max={300}
            value={draft ?? entry.size}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitSize}
            onKeyDown={(e) => e.key === "Enter" && commitSize()}
            aria-label="Size in percent"
          />
          %
        </label>
        <button type="button" className="btn btn-sm" onClick={() => onChange({ rotation: (entry.rotation + 90) % 360 })} aria-label="Rotate 90 degrees clockwise">
          ↻ {entry.rotation}°
        </button>
        <select
          className="select select-sm"
          value={entry.bed ?? 0}
          onChange={(e) => onChange({ bed: Number(e.target.value) })}
          aria-label="U1 plate"
          title="Which U1 plate prints this model"
        >
          <option value={0}>{placedOn.length && beds > 1 ? `Auto · plate ${placedOn.join(", ")}` : "Plate: auto"}</option>
          {Array.from({ length: bedChoices }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              Plate {i + 1}
              {i + 1 > beds ? " (new)" : ""}
            </option>
          ))}
        </select>
      </div>
      <OrientControls compact orient={entry.orient} onOrient={(orient) => onChange({ orient: orient ?? null })} picking={picking} onPicking={onPicking} />
    </div>
  );
}

/** Display colour of each filament of a model (index 1 = filament 1): the toolhead it is mapped to. */
function filamentColors(e: PlateEntry, mesh: MeshData, tools: ToolLoad[]) {
  const count = Math.max(e.filamentToTool.length, ...mesh.groups.map((g) => g.filament)) + 1;
  return Array.from({ length: count }, (_, f) => tools[e.filamentToTool[Math.max(1, f) - 1] ?? 0]?.color ?? "#9CA3AF");
}

/**
 * The filaments (1-based) this plate of the model prints with, as the preview colours them. Before the
 * mesh loads, every filament the entry maps.
 */
function usedFilaments(e: PlateEntry, mesh?: MeshData) {
  const list = mesh ? mesh.groups.map((g) => Math.max(1, g.filament)) : e.filamentToTool.map((_, i) => i + 1);
  return [...new Set(list.length ? list : [1])].sort((a, b) => a - b);
}
