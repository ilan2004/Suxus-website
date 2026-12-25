"use client";

import { useState } from "react";
import { addToCart } from "@/lib/cart";
import { waLink } from "@/lib/site";

/**
 * How much to add: cloth in pieces by the piece; cloth by the metre starts at 1.6 m (one shirt), 3.2 m (two) or any
 * length from 1 m, in 0.1 m steps — never more than is in stock. The quantity in stock is not shown (a small number
 * makes the shop look short of cloth); someone who asks for more is pointed to WhatsApp.
 */
export function AddToCart({ code, unit, available, pieceMtr, compact }: { code: string; unit?: "metre" | "piece"; available: number; pieceMtr?: number | null; compact?: boolean }) {
  const piece = unit === "piece";
  const [qty, setQty] = useState<number>(piece ? 1 : Math.min(1.6, available));
  const [more, setMore] = useState(false);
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
              <input type="number" min={1} step={1} value={qty} onChange={(e) => {
                const want = Math.round(Number(e.target.value) || 1);
                setMore(want > available);
                setQty(Math.max(1, Math.min(available, want)));
              }} aria-label="Pieces" />
            </label>
          ) : (
            <>
              {presets.map((m) => (
                <button key={m} type="button" className={qty === m ? "on" : undefined} onClick={() => (setQty(m), setMore(false))}>
                  {m} m{m === 1.6 ? " · 1 shirt" : m === 3.2 ? " · 2 shirts" : ""}
                </button>
              ))}
              <label>
                or
                <input
                  type="number"
                  min={1}
                  step={0.1}
                  value={qty}
                  onChange={(e) => {
                    const want = Math.round((Number(e.target.value) || 1) * 10) / 10;
                    setMore(want > available);
                    setQty(Math.max(1, Math.min(available, want)));
                  }}
                  aria-label="Metres"
                />
                m
              </label>
            </>
          )}
          {more && (
            <span className="atc-left" role="status">
              {piece ? "Need more pieces?" : "Need a longer length?"} <a href={waLink(`SUXUS | Heritage Tailor — I need ${piece ? "more pieces" : "a longer length"} of ${code}.`)}>Ask us on WhatsApp</a>
            </span>
          )}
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
