"use client";

import { useState } from "react";
import { addToCart } from "@/lib/cart";
import { amount, lengthNote, presetsFor, type Lengths, type Sized } from "@/lib/length";
import { waLink } from "@/lib/site";
import { LengthInput } from "./LengthInput";

/**
 * Buy the cloth. The length starts at one shirt or one trouser by the ERP Type (pieces and gift boxes: 1 piece) and can
 * be changed in 0.1 m steps, never above what is in stock. With no Type the customer chooses it first. On a card
 * (compact) only the button and what the length is for; the length is changed in the details.
 */
export function AddToCart({
  f,
  lengths,
  qty,
  onQty,
  compact,
  onChange,
}: {
  f: Sized & { code: string; available: number; rate?: number; pieceMtr?: number | null };
  lengths: Lengths;
  /** null = not chosen yet */
  qty: number | null;
  onQty: (qty: number) => void;
  compact?: boolean;
  /** card: open the details to change the length */
  onChange?: () => void;
}) {
  const piece = f.unit === "piece";
  const [more, setMore] = useState(false);
  const [added, setAdded] = useState<"no" | "yes" | "all">("no");
  const note = lengthNote(f, lengths, qty);
  if (!(f.available > 0)) return null;
  // the shop sells from 1 m
  if (!piece && f.available < 1) return <span className="atc-note">{note ?? `Only ${f.available} m left`}</span>;
  const add = () => {
    if (qty == null) return onChange?.();
    setAdded(addToCart(f.code, qty, f.available) ? "yes" : "all");
    setTimeout(() => setAdded("no"), 2500);
  };
  const presets = piece ? [] : presetsFor(f, lengths);
  return (
    <div className={`atc${compact ? " compact" : ""}`} data-testid={`atc-${f.code}`}>
      {!compact && (
        <div className="atc-qty">
          {presets.map(({ m, label }) => (
            <button key={m} type="button" className={qty === m ? "pre on" : "pre"} onClick={() => (onQty(m), setMore(false))}>
              {label} · {m} m
            </button>
          ))}
          <span>
            {piece ? `Pieces${f.pieceMtr ? ` (${f.pieceMtr} m each)` : ""}` : presets.length ? "or" : "Length"}{" "}
            <LengthInput value={qty} max={f.available} piece={piece} label={piece ? "Pieces" : "Metres"} onChange={(q, over) => (onQty(q), setMore(over))} />
          </span>
          {more && (
            <span className="atc-left" role="status">
              {piece ? "Need more pieces?" : "Need a longer length?"} <a href={waLink(`SUXUS | Heritage Tailor — I need ${piece ? "more pieces" : "a longer length"} of ${f.code}.`)}>Ask us on WhatsApp</a>
            </span>
          )}
        </div>
      )}
      {/* in the details this bar stays at the bottom of the screen while the page is scrolled */}
      <div className="atc-bar">
        <button type="button" className={`btn${compact ? " small" : " gold"}`} onClick={add} disabled={qty == null && !compact} data-testid={`add-${f.code}`}>
          {added === "yes" ? "Added ✓" : added === "all" ? "All we have is in your cart" : qty == null ? "Choose length" : `Add ${amount(f, qty)}${compact ? "" : ` to cart${f.rate ? ` · ₹${(Math.round(qty * f.rate * 100) / 100).toLocaleString("en-IN")}` : ""}`}`}
        </button>
        {note && (
          <span className="atc-note" data-testid={`note-${f.code}`}>
            {note}
          </span>
        )}
        {compact && !piece && qty != null && f.available > 1 && (
          <button type="button" className="atc-change" onClick={onChange}>
            Change length
          </button>
        )}
        {added !== "no" && (
          <a className="atc-go" href="/cart/">
            Go to cart →
          </a>
        )}
      </div>
    </div>
  );
}
