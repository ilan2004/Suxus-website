"use client";

import { useState } from "react";
import { addToCart } from "@/lib/cart";

/**
 * How much to add: cloth in pieces by the piece; cloth by the metre starts at 1.6 m (one shirt), 3.2 m (two) or any
 * length from 1 m, in 0.1 m steps — never more than is in stock.
 */
export function AddToCart({ code, unit, available, pieceMtr, compact }: { code: string; unit?: "metre" | "piece"; available: number; pieceMtr?: number | null; compact?: boolean }) {
  const piece = unit === "piece";
  const [qty, setQty] = useState<number>(piece ? 1 : Math.min(1.6, available));
  const [added, setAdded] = useState(false);
  if (!(available > 0) || (!piece && available < 1)) return null;
  const add = () => {
    addToCart(code, qty, available);
    setAdded(true);
    setTimeout(() => setAdded(false), 2500);
  };
  const presets = piece ? [] : [1.6, 3.2].filter((m) => m <= available);
  return (
    <div className={`atc${compact ? " compact" : ""}`} data-testid={`atc-${code}`}>
      {!compact && (
        <div className="atc-qty">
          {piece ? (
            <label>
              Pieces{pieceMtr ? ` (${pieceMtr} m each)` : ""}
              <input type="number" min={1} max={available} step={1} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(available, Math.round(Number(e.target.value) || 1))))} aria-label="Pieces" />
            </label>
          ) : (
            <>
              {presets.map((m) => (
                <button key={m} type="button" className={qty === m ? "on" : undefined} onClick={() => setQty(m)}>
                  {m} m{m === 1.6 ? " · 1 shirt" : m === 3.2 ? " · 2 shirts" : ""}
                </button>
              ))}
              <label>
                or
                <input
                  type="number"
                  min={1}
                  max={available}
                  step={0.1}
                  value={qty}
                  onChange={(e) => setQty(Math.max(1, Math.min(available, Math.round((Number(e.target.value) || 1) * 10) / 10)))}
                  aria-label="Metres"
                />
                m
              </label>
            </>
          )}
          <span className="atc-left">{piece ? `${available} in stock` : `${available} m in stock`}</span>
        </div>
      )}
      <button type="button" className={`btn${compact ? " small" : " gold"}`} onClick={add} data-testid={`add-${code}`}>
        {added ? "Added ✓" : compact ? (piece ? "Add to cart" : "Add 1.6 m") : "Add to cart"}
      </button>
      {added && (
        <a className="atc-go" href="/cart/">
          Go to cart →
        </a>
      )}
    </div>
  );
}
