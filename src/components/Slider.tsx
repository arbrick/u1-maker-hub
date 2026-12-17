"use client";

import { useState } from "react";

/** A range input that only reports its value when released, so dragging does not send a command per step. */
export function Slider({ label, unit, min, max, step, value, onCommit, disabled }: { label: string; unit: string; min: number; max: number; step: number; value: number; onCommit: (v: number) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;
  const id = label.replace(/\s+/g, "-").toLowerCase();
  return (
    <label className="field" htmlFor={id}>
      <span style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
        <span style={{ fontWeight: 500 }}>{label}</span>
        <strong>
          {shown}
          {unit}
        </strong>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        disabled={disabled}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={() => {
          if (draft != null) onCommit(draft);
          setDraft(null);
        }}
        onKeyUp={() => {
          if (draft != null) onCommit(draft);
          setDraft(null);
        }}
      />
    </label>
  );
}
