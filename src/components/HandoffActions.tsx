"use client";

import { useState } from "react";
import type { ImportMode, Integrations } from "@/lib/integrations.ts";
import type { PancakeResult } from "@/lib/pancake.ts";
import { api } from "@/lib/format";
import { ExternalIcon } from "./Icons";

const MODES: Record<ImportMode, string> = { objects: "Objects only", settings: "Objects and project settings", ask: "Ask in PancakeSlicer" };

type Props = { designId: number; instanceId: number; integrations: Integrations; disabled: boolean };

const isWebUrl = (url: string) => /^https?:\/\//.test(url);

/** "Open in PancakeSlicer" and "Save to PrintStash", each shown only when configured. */
export function HandoffActions({ designId, instanceId, integrations, disabled }: Props) {
  const { pancake, printstash } = integrations;
  const [mode, setMode] = useState<ImportMode>(pancake.import_mode);
  const [busy, setBusy] = useState<"printstash" | "pancake" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState<{ pancake?: string; printstash?: string }>({});

  if (!pancake.configured && !printstash.configured) return null;

  const run = async (target: "printstash" | "pancake") => {
    setBusy(target);
    setError(null);
    try {
      const body = JSON.stringify({ designId, instanceId, ...(target === "pancake" ? { importMode: mode } : {}) });
      const result = await api<Partial<PancakeResult>>(`/api/handoff/${target}`, { method: "POST", body });
      setLinks((l) => ({ pancake: result.open_url ?? l.pancake, printstash: result.printstash?.model_url ?? l.printstash }));
      if (result.open_url && isWebUrl(result.open_url)) {
        // Null when blocked or in a standalone PWA: the link below remains.
        const opened = window.open(result.open_url, "_blank");
        if (opened) opened.opener = null;
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const link = (url: string | undefined, label: string) =>
    url &&
    isWebUrl(url) && (
      <a className="btn" href={url} target="_blank" rel="noopener noreferrer">
        {label} <ExternalIcon size={14} />
      </a>
    );

  return (
    <>
      {pancake.configured && (
        <>
          <label className="label" htmlFor="pancake-mode">
            Import into PancakeSlicer
          </label>
          <select id="pancake-mode" className="select" value={mode} onChange={(e) => setMode(e.target.value as ImportMode)}>
            {Object.entries(MODES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <button type="button" className="btn" disabled={disabled || busy !== null} onClick={() => run("pancake")}>
            {busy === "pancake" ? "Preparing…" : "Open in PancakeSlicer"}
          </button>
          {link(links.pancake, "Go to PancakeSlicer")}
        </>
      )}
      {printstash.configured && (
        <>
          <button type="button" className="btn" disabled={disabled || busy !== null} onClick={() => run("printstash")}>
            {busy === "printstash" ? "Saving…" : "Save to PrintStash"}
          </button>
          {link(links.printstash, "View in PrintStash")}
        </>
      )}
      {error && <div className="notice error">{error}</div>}
    </>
  );
}
