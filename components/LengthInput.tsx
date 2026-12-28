"use client";

import { useState } from "react";

/** − 1.3 + : a length in 0.1 m steps (or whole pieces), typed or tapped; never more than is left. Empty until chosen. */
export function LengthInput({ value, max, piece, label, onChange }: { value: number | null; max: number; piece?: boolean; label: string; onChange: (qty: number, wantedMore: boolean) => void }) {
  // what is being typed ("1." on the way to 1.8); dropped when the field is left
  const [draft, setDraft] = useState<string | null>(null);
  const step = piece ? 1 : 0.1;
  const min = Math.min(1, max);
  const tidy = (v: number) => (piece ? Math.round(v) : Math.round(v * 10) / 10);
  const choose = (v: number) => {
    const want = tidy(v);
    onChange(Math.max(min, Math.min(max, want)), want > max);
    return want > max;
  };
  return (
    <span className="len">
      <button type="button" aria-label={`Less: ${label}`} disabled={value == null || value <= min} onClick={() => (setDraft(null), choose((value ?? min) - step))}>
        −
      </button>
      <input
        type="number"
        inputMode={piece ? "numeric" : "decimal"}
        min={min}
        max={max}
        step={step}
        placeholder="–"
        value={draft ?? value ?? ""}
        onChange={(e) => {
          setDraft(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value && v >= min && choose(v)) setDraft(null);
        }}
        onBlur={() => setDraft(null)}
        aria-label={label}
      />
      <button type="button" aria-label={`More: ${label}`} disabled={value != null && value >= max} onClick={() => (setDraft(null), choose(value == null ? min : value + step))}>
        +
      </button>
      {piece ? "pc" : "m"}
    </span>
  );
}
