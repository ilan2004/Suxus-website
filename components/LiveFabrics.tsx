"use client";

import { useEffect, useState } from "react";
import { ERP_URL, TRYON_ON_SITE, TRYON_URL, waLink } from "@/lib/site";
import { FabricGallery, type GalleryPhoto } from "./FabricGallery";
import { AddToCart } from "./AddToCart";
import { AlsoLike, FabricFacts } from "./FabricFacts";
import { reachesBy, type Delivery } from "@/lib/cart";
import { amount, DEFAULT_LENGTHS, lengthNote, startQty, widthOf, type Lengths } from "@/lib/length";

export type Fabric = {
  code: string;
  name: string;
  colour: string | null;
  pattern: string | null;
  kind: "Shirting" | "Suiting";
  rate: number;
  thumb: string | null;
  photo: string | null;
  /** all the fabric's photos from the ERP, main first (older ERP: missing) */
  photos?: GalleryPhoto[];
  /** stock has run out (the ERP's "soldOut" list) */
  soldOut?: boolean;
  /** came in during the last 14 days (the ERP lists these first) */
  isNew?: boolean;
  addedOn?: string;
  /** cloth sold in whole pieces: rate per piece, ordered on WhatsApp */
  unit?: "metre" | "piece";
  /** metres in one piece */
  pieceMtr?: number | null;
  /** the real MRP (supplier's / typed), above the rate: shown crossed out */
  mrp?: number | null;
  /** metres / whole pieces left — the most the cart takes */
  available?: number;
  /** the collection it belongs to in the ERP (shown as its own section) */
  collection?: string | null;
  /** "Item description" from the ERP: the text of its quality, or its own */
  description?: string | null;
  /** linen yarn count, e.g. "60 × 60" (older ERP: missing) */
  lea?: string | null;
  /** what it is made of, as typed in the ERP (older ERP: missing) */
  composition?: string | null;
  /** what the ERP Type says it is for; null = Type blank: the customer chooses the length */
  cut?: "shirt" | "trouser" | null;
};

/** Today's rate, with the MRP crossed out and the saving when there is a real MRP; a piece shows its length. */
export function Price({ f }: { f: Fabric }) {
  if (!(f.rate > 0)) return <span>Ask for the rate</span>;
  const off = f.mrp && f.mrp > f.rate ? Math.round(((f.mrp - f.rate) / f.mrp) * 100) : 0;
  return (
    <>
      {off > 0 && (
        <s className="fab-mrp" aria-label={`MRP ₹${f.mrp!.toLocaleString("en-IN")}`}>
          ₹{f.mrp!.toLocaleString("en-IN")}
        </s>
      )}
      ₹{f.rate.toLocaleString("en-IN")}{" "}
      {/* a piece with its length: "for a 2 m piece", so the length is never read as a price per metre */}
      <span>{f.unit === "piece" ? (f.pieceMtr ? `for a ${f.pieceMtr} m piece` : "/ piece") : "/ metre"}</span>
      {off > 0 && <span className="fab-off">{off}% off</span>}
    </>
  );
}

/** One request for all the fabric lists on a page (a collection, then the general list); asked again after a minute. */
let asked: { at: number; answer: Promise<{ ok: boolean; fabrics: Fabric[]; pieces?: Fabric[]; soldOut?: Fabric[]; lengths?: Lengths; delivery?: Delivery }> } | null = null;
export function loadFabrics() {
  if (!asked || Date.now() - asked.at > 60_000) {
    const mine = { at: Date.now(), answer: fetch(`${ERP_URL}/api/public/fabrics`).then((r) => r.json()) };
    asked = mine;
    mine.answer.catch(() => asked === mine && (asked = null));
  }
  return asked.answer;
}

/** new arrivals first (newest first), then the rest, sold out last */
const rank = (f: Fabric) => (f.soldOut ? 2 : f.isNew ? 0 : 1);

const FILTERS = [
  { v: "all", en: "All", ml: "എല്ലാം" },
  { v: "Shirting", en: "Shirting", ml: "ഷർട്ടിങ്" },
  { v: "Suiting", en: "Suiting", ml: "സ്യൂട്ടിങ് / പാന്റ്" },
] as const;

/* Fabrics in stock right now, read live from the shop's ERP (photo, code, name, rate per metre). The ERP shows
   only active fabrics with stock and a photo, and no cost or supplier details. */
export function LiveFabrics({
  limit,
  filters = true,
  moreHref,
  collection,
  without,
}: {
  limit?: number;
  filters?: boolean;
  moreHref?: string;
  /** only this ERP collection: titled by shade, and nothing that is sold out */
  collection?: string;
  /** leave out this collection (it has its own section on the page) */
  without?: string;
}) {
  const [list, setList] = useState<Fabric[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<(typeof FILTERS)[number]["v"]>("all");
  const [open, setOpen] = useState<Fabric | null>(null);
  const [lengths, setLengths] = useState<Lengths>(DEFAULT_LENGTHS);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  // the length (or pieces) chosen for a fabric: its card, the details, "Stitch it" and WhatsApp all use the same one
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const qtyOf = (f: Fabric) => chosen[f.code] ?? startQty(f, lengths);
  const pick = (f: Fabric) => (q: number) => setChosen((c) => ({ ...c, [f.code]: q }));
  const stitchHref = (f: Fabric) => {
    const q = qtyOf(f);
    return `/order/?fabric=${encodeURIComponent(f.code)}${f.unit !== "piece" && q ? `&m=${q}` : ""}`;
  };
  /** ", 1.3 m – one trouser" / ", 1 piece" */
  const howMuch = (f: Fabric) => {
    const q = qtyOf(f);
    if (!q) return "";
    const note = lengthNote(f, lengths, q);
    return `, ${note?.startsWith(amount(f, q)) ? note : amount(f, q)}`;
  };

  // the footer's Shirting / Suiting links: ?kind=Suiting
  useEffect(() => {
    const k = new URLSearchParams(window.location.search).get("kind");
    if (filters && FILTERS.some((f) => f.v === k)) setKind(k as (typeof FILTERS)[number]["v"]);
  }, [filters]);

  useEffect(() => {
    let live = true;
    loadFabrics()
      // in stock first, then the sold-out ones (older ERP: no soldOut list)
      .then(
        (j) => {
          if (!live) return;
          if (j.ok && j.lengths) setLengths(j.lengths);
          if (j.ok && j.delivery) setDelivery(j.delivery);
          return j.ok
            ? setList(
                [...j.fabrics, ...((j.pieces ?? []) as Fabric[]).map((f) => ({ ...f, unit: "piece" as const })), ...((j.soldOut ?? []) as Fabric[]).map((f) => ({ ...f, soldOut: true }))]
                  .map((f, i) => ({ f, i }))
                  .sort((a, b) => rank(a.f) - rank(b.f) || (rank(a.f) === 0 ? (b.f.addedOn ?? "").localeCompare(a.f.addedOn ?? "") : 0) || a.i - b.i)
                  .map((x) => x.f),
              )
            : setFailed(true);
        },
      )
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const all = (list ?? []).filter((f) => (collection ? f.collection === collection && !f.soldOut && (f.available ?? 0) > 0 : !without || f.collection !== without));
  // a collection: shirting first, then suiting, each by code
  if (collection) all.sort((a, b) => Number(a.kind === "Suiting") - Number(b.kind === "Suiting") || a.code.localeCompare(b.code));

  if (collection && !failed && list && all.length === 0) {
    return (
      <p className="muted">
        All shades are sold out just now. <a href={waLink(`SUXUS | Heritage Tailor — please tell me when ${collection} is back in stock.`)}>Ask on WhatsApp</a> when it is back.
      </p>
    );
  }
  if (failed || (list && list.length === 0)) {
    return (
      <p className="muted">
        See the full range in our showroom, or <a href={waLink("SUXUS | Heritage Tailor — please send me today's fabrics.")}>ask on WhatsApp</a> for today&apos;s
        fabrics.
      </p>
    );
  }

  const shown = all.filter((f) => kind === "all" || f.kind === kind);
  const cut = limit ? shown.slice(0, limit) : shown;

  return (
    <div className="fabrics">
      {filters && list && (
        <div className="fab-filters" role="radiogroup" aria-label="Fabric type">
          {FILTERS.map((f) => {
            const n = f.v === "all" ? list.length : list.filter((x) => x.kind === f.v).length;
            return (
              <button key={f.v} type="button" role="radio" aria-checked={kind === f.v} onClick={() => setKind(f.v)}>
                {f.en} <span lang="ml">{f.ml}</span> <span className="n">{n}</span>
              </button>
            );
          })}
        </div>
      )}

      <ul className="fab-grid" aria-busy={!list}>
        {!list &&
          Array.from({ length: limit ?? 8 }, (_, i) => (
            <li key={i} className="fab-card skeleton" aria-hidden="true">
              <span className="fab-img" />
              <span className="fab-line" />
              <span className="fab-line short" />
            </li>
          ))}
        {cut.map((f) => (
          <li key={f.code} className={`fab-card${f.soldOut ? " sold-out" : ""}`}>
            <button type="button" className="fab-open" onClick={() => setOpen(f)} aria-label={`${f.name} ${f.code} — details${f.soldOut ? " (sold out)" : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="fab-img" src={f.thumb ?? f.photo ?? ""} alt={`${f.name} fabric`} loading="lazy" />
              {!collection && <span className="fab-kind">{f.kind}</span>}
              {f.isNew && !f.soldOut && (
                <span className="fab-new">
                  New <span lang="ml">പുതിയത്</span>
                </span>
              )}
              {f.soldOut && (
                <span className="fab-soldout">
                  Sold out <span lang="ml">വിറ്റുതീർന്നു</span>
                </span>
              )}
            </button>
            <div className="fab-body">
              <span className="fab-code">{f.code}</span>
              <h3>{collection ? (f.colour ?? f.name) : f.name}</h3>
              {/* a collection mixes shirting and suiting: said on each card */}
              {collection && (
                <p className="fab-type" data-testid="fab-type">
                  {f.kind}
                  {f.lea ? ` · ${f.lea} lea` : ""}
                </p>
              )}
              <p className="fab-rate">
                <Price f={f} />
              </p>
              {f.soldOut ? (
                <a className="fab-order" href={waLink(`SUXUS | Heritage Tailor — fabric ${f.code} (${f.name}) is sold out. Do you have it again, or something similar?`)} target="_blank" rel="noopener">
                  Ask for similar →
                </a>
              ) : (
                <div className="fab-buy">
                  {/* buy the cloth (cart, sent by courier); by the metre it can also be stitched */}
                  {f.available ? <AddToCart f={{ ...f, available: f.available }} lengths={lengths} qty={qtyOf(f)} onQty={pick(f)} onChange={() => setOpen(f)} compact /> : null}
                  {/* every fabric can also be stitched (the cloth, then the stitching) */}
                  <a className="fab-order" href={stitchHref(f)}>
                    Stitch it →
                  </a>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>

      {list && !collection && (
        <p className="muted small mt-s">
          Today&apos;s rate per metre, stitching extra. Please confirm in the shop — rates change through the year.
          {moreHref && limit && shown.length > limit && (
            <>
              {" "}
              <a className="arrow-link" href={moreHref}>
                See all {list.length} fabrics
              </a>
            </>
          )}
        </p>
      )}

      {open && (
        <div className="fab-modal" role="dialog" aria-modal="true" aria-label={open.name} onClick={() => setOpen(null)}>
          {/* a new sheet for each fabric: it opens at the top, on its first photo */}
          <div key={open.code} className="fab-sheet" onClick={(e) => e.stopPropagation()}>
            <FabricGallery photos={open.photos?.length ? open.photos : [{ photo: open.photo, thumb: open.thumb }]} name={open.name} />
            <div className="fab-sheet-body">
              <span className="fab-code">
                {open.code} · {open.kind}
                {open.pattern ? ` · ${open.pattern}` : ""}
                {open.isNew && !open.soldOut ? " · New arrival" : ""}
              </span>
              <h3>{open.name}</h3>
              <p className="fab-rate">
                <Price f={open} />
              </p>
              {(open.lea || widthOf(open)) && (
                <p className="fab-spec" data-testid="spec">
                  {[open.lea && `${open.lea} lea`, widthOf(open) && `${widthOf(open)}″ wide`].filter(Boolean).join(" · ")}
                </p>
              )}
              {open.description && (
                <p className="fab-about" data-testid="item-description">
                  {open.description}
                </p>
              )}
              {open.soldOut && (
                <p className="fab-soldout-note" data-testid="sold-out-note">
                  Sold out — this fabric has run out. Ask us on WhatsApp for it again or something similar.{" "}
                  <span lang="ml">ഈ തുണി വിറ്റുതീർന്നു.</span>
                </p>
              )}
              {/* buy the cloth: how much, then the cart (sent by courier) */}
              {!open.soldOut && open.available ? <AddToCart key={open.code} f={{ ...open, available: open.available }} lengths={lengths} qty={qtyOf(open)} onQty={pick(open)} /> : null}
              {!open.soldOut && open.available ? (
                <div className="fab-trust" data-testid="trust">
                  <p>
                    Pay today, reaches by <b>{reachesBy(true)}</b> in Kerala, <b>{reachesBy(false)}</b> in other states
                  </p>
                  <p>
                    Pay by UPI
                    {delivery && delivery.freeKerala > 0 ? ` · Free delivery in Kerala from ₹${delivery.freeKerala.toLocaleString("en-IN")}` : ""}
                    {delivery && delivery.freeOther > 0 ? `, other states from ₹${delivery.freeOther.toLocaleString("en-IN")}` : ""}
                  </p>
                </div>
              ) : null}
              <div className="actions">
                {!open.soldOut && (
                  <a className="btn" href={stitchHref(open)} data-testid="order-fabric">
                    Get it stitched
                  </a>
                )}
                <a
                  className={`btn${open.soldOut ? " gold" : ""}`}
                  href={waLink(open.soldOut ? `SUXUS | Heritage Tailor — fabric ${open.code} (${open.name}) is sold out. Do you have it again, or something similar?` : `SUXUS | Heritage Tailor — I'm interested in fabric ${open.code} (${open.name})${howMuch(open)}.`)}
                  target="_blank"
                  rel="noopener"
                >
                  {open.soldOut ? "Ask for it on WhatsApp" : "Ask on WhatsApp"}
                </a>
                {TRYON_ON_SITE && open.kind === "Shirting" && !open.soldOut && open.unit !== "piece" && (
                  <a className="btn ghost" href={TRYON_URL} target="_blank" rel="noopener">
                    Try it on your photo
                  </a>
                )}
              </div>
              <FabricFacts f={open} lengths={lengths} delivery={delivery} />
              <AlsoLike f={open} list={list ?? []} onOpen={setOpen} />
              <button type="button" className="fab-close" onClick={() => setOpen(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
