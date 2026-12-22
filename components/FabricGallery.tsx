"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export type GalleryPhoto = { photo: string | null; thumb: string | null };

/*
 * All the fabric's photos from the ERP (main first), like a clothing shop's product view:
 * ← → keys, the arrows or a swipe change the photo; on a computer the photo zooms where the mouse is,
 * on a phone a tap zooms in there (drag to look around, tap again to zoom out).
 */
export function FabricGallery({ photos, name }: { photos: GalleryPhoto[]; name: string }) {
  const list = photos.filter((p) => p.photo || p.thumb);
  const [i, setI] = useState(0);
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const n = list.length;
  const go = (d: number) => {
    setZoom(null);
    setI((cur) => (cur + d + n) % n);
  };

  useEffect(() => {
    if (n < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);

  // the next photo loads in the background, so the arrow shows it at once
  useEffect(() => {
    const next = list[(i + 1) % n]?.photo;
    if (next) new Image().src = next;
  }, [i, n, list]);

  if (!n) return null;
  const cur = list[i];
  const at = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)), y: Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)) };
  };

  return (
    <div className="gal">
      <div
        className={`gal-main${zoom ? " zoomed" : ""}`}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse") setZoom((e.target as HTMLElement).closest("button") ? null : at(e));
          else if (zoom && touch.current) {
            touch.current.moved = true;
            setZoom(at(e)); // drag to look around the zoomed photo
          }
        }}
        onPointerLeave={(e) => e.pointerType === "mouse" && setZoom(null)}
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse") touch.current = { x: e.clientX, y: e.clientY, moved: false };
        }}
        onPointerUp={(e) => {
          const t = touch.current;
          touch.current = null;
          if (e.pointerType === "mouse" || !t) return;
          const dx = e.clientX - t.x;
          if (!zoom && n > 1 && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(e.clientY - t.y)) return go(dx < 0 ? 1 : -1); // swipe
          if (!t.moved) setZoom(zoom ? null : at(e)); // tap: zoom in there / out
        }}
        aria-label={`${name} — photo ${i + 1} of ${n}`}
        role="img"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={cur.photo ?? cur.thumb ?? i}
          src={cur.photo ?? cur.thumb ?? ""}
          alt=""
          draggable={false}
          style={zoom ? { transform: "scale(2.6)", transformOrigin: `${zoom.x}% ${zoom.y}%` } : undefined}
        />
        {n > 1 && (
          <>
            <button type="button" className="gal-arrow prev" onClick={(e) => (e.stopPropagation(), go(-1))} onPointerUp={(e) => e.stopPropagation()} aria-label="Previous photo">
              ‹
            </button>
            <button type="button" className="gal-arrow next" onClick={(e) => (e.stopPropagation(), go(1))} onPointerUp={(e) => e.stopPropagation()} aria-label="Next photo">
              ›
            </button>
            <span className="gal-count">
              {i + 1} / {n}
            </span>
          </>
        )}
        <span className="gal-hint">{zoom ? "Tap to zoom out" : "Tap or point to zoom"}</span>
      </div>
      {n > 1 && (
        <div className="gal-thumbs" role="tablist" aria-label="Photos">
          {list.map((p, k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={k === i}
              aria-label={`Photo ${k + 1}`}
              className={k === i ? "on" : undefined}
              onClick={() => (setZoom(null), setI(k))}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.thumb ?? p.photo ?? ""} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
