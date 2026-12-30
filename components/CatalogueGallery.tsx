"use client";

import { useEffect, useMemo, useState } from "react";
import { ERP_URL, waLink } from "@/lib/site";

type Swatch = { ref: string; no: string | null; range: string; category: string; thumb: string; image: string; plain?: boolean };

const CATEGORIES = [
  { v: "all", en: "All fabrics", ml: "എല്ലാം" },
  { v: "School uniforms", en: "School uniforms", ml: "സ്കൂൾ യൂണിഫോം" },
  { v: "restaurant", en: "Restaurant uniforms", ml: "റെസ്റ്റോറന്റ് യൂണിഫോം" },
  { v: "Uniform colours", en: "Uniform colours", ml: "യൂണിഫോം നിറങ്ങൾ" },
  { v: "Shirting", en: "Shirting", ml: "ഷർട്ടിങ്" },
  { v: "Suiting", en: "Suiting", ml: "സ്യൂട്ടിങ്" },
] as const;
type Tab = { v: string; en: string; ml: string };
const PAGE = 48;
const UNIFORMS = ["School uniforms", "Uniform colours"];

/* Restaurant & hotel staff uniforms: hard-wearing, wash-fast ranges picked from the whole catalogue (a swatch can also
   sit in its own category). Chef & kitchen: plain colours that take daily hot washes; service shirts: plain and check
   P/V and P/C uniform shirting; trousers: plain suiting. */
const CHEF = /^(Colour card|Colour palette|fade-resistant uniform fabric|Spun-Tex|Hotspun|Magnum Imported Spun)/i;
const SERVICE = /^(Scottish|Scholar|Trump|Belinda|Feelz|Focus 40s|Baleno|INOX|Talent Checks|Checks Junction|Classic Checks|Premier Checks|British Checks|Superior Checks)/i;
const TROUSER = /^(Leader suitings|Starline suitings|Vistara|Suitings|Big Boss Concorde)/i;
const RESTAURANT: Record<string, RegExp> = { chef: CHEF, service: SERVICE, trousers: TROUSER };
const RESTAURANT_TABS: Tab[] = [
  { v: "restaurant", en: "All restaurant uniforms", ml: "എല്ലാം" },
  { v: "chef", en: "Chef & kitchen", ml: "ഷെഫ് / കിച്ചൺ" },
  { v: "service", en: "Service shirts", ml: "സർവീസ് ഷർട്ട്" },
  { v: "trousers", en: "Trousers", ml: "പാന്റ്" },
];

/** Whether a swatch belongs on a tab: a category, or one of the picked groups above. */
function inTab(v: string, s: Swatch) {
  if (v === "all") return true;
  if (v === "uniforms") return UNIFORMS.includes(s.category);
  if (v === "restaurant") return CHEF.test(s.range) || SERVICE.test(s.range) || TROUSER.test(s.range);
  if (RESTAURANT[v]) return RESTAURANT[v].test(s.range);
  return s.category === v;
}

/* A shared link can open the catalogue on one part of it: ?cat=restaurant, uniforms (both uniform tabs), school,
   colours, shirting or suiting. Only that part's tabs are shown, with a link back to everything. */
const FOCUS: Record<string, { tabs: Tab[]; label: string }> = {
  restaurant: { tabs: RESTAURANT_TABS, label: "Restaurant & hotel uniform fabrics" },
  hotel: { tabs: RESTAURANT_TABS, label: "Restaurant & hotel uniform fabrics" },
  uniforms: { tabs: [{ v: "uniforms", en: "All uniform fabrics", ml: "എല്ലാ യൂണിഫോം തുണികളും" }, ...CATEGORIES.filter((c) => UNIFORMS.includes(c.v))], label: "Uniform fabrics" },
  school: { tabs: CATEGORIES.filter((c) => c.v === "School uniforms"), label: "School uniforms" },
  colours: { tabs: CATEGORIES.filter((c) => c.v === "Uniform colours"), label: "Uniform colours" },
  shirting: { tabs: CATEGORIES.filter((c) => c.v === "Shirting"), label: "Shirting" },
  suiting: { tabs: CATEGORIES.filter((c) => c.v === "Suiting"), label: "Suiting" },
};
FOCUS.uniform = FOCUS.uniforms;

const title = (s: Swatch) => (s.no ? `No. ${s.no}` : s.ref);
const ask = (s: Swatch) =>
  waLink(`SUXUS | Heritage Tailor — I'm interested in this fabric from your catalogue: ${s.range}, ${title(s)} (ref ${s.ref}). Please share the price and availability.`);

/* The supplier fabric catalogue, read live from the shop's ERP: swatches that passed the picture check and were not
   rejected on the review screen. Reference, printed number, range and category only — no supplier or price details. */
export function CatalogueGallery() {
  const [list, setList] = useState<Swatch[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [cat, setCat] = useState<string>("all");
  const [range, setRange] = useState("all");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<number | null>(null);
  const [focus, setFocus] = useState<(typeof FOCUS)[string] | null>(null);

  useEffect(() => {
    const f = FOCUS[(new URLSearchParams(window.location.search).get("cat") ?? "").toLowerCase()];
    if (!f) return;
    setFocus(f);
    setCat(f.tabs[0].v);
    document.getElementById("fabrics")?.scrollIntoView();
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`${ERP_URL}/api/public/catalogue`)
      .then((r) => r.json())
      .then((j) => live && (j.ok ? setList(j.swatches) : setFailed(true)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const inCat = useMemo(() => (list ?? []).filter((s) => inTab(cat, s)), [list, cat]);
  const ranges = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of inCat) m.set(s.range, (m.get(s.range) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [inCat]);
  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return inCat.filter(
      (s) =>
        (range === "all" || s.range === range) &&
        (!term || (s.no ?? "").toLowerCase().includes(term) || s.ref.toLowerCase().includes(term) || s.range.toLowerCase().includes(term)),
    );
  }, [inCat, range, q]);
  const page = filtered.slice(0, shown);
  const cur = open !== null ? filtered[open] : null;

  useEffect(() => setShown(PAGE), [cat, range, q]);
  useEffect(() => setRange("all"), [cat]);

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : Math.min(filtered.length - 1, i + 1)));
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : Math.max(0, i - 1)));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, filtered.length]);

  if (failed || (list && list.length === 0)) {
    return (
      <p className="muted">
        Our fabric catalogue is being updated. <a href={waLink("SUXUS | Heritage Tailor — please send me your fabric catalogue.")}>Ask on WhatsApp</a> and
        we&apos;ll send it to you.
      </p>
    );
  }

  return (
    <div className="cat">
      <div className="fab-filters" role="radiogroup" aria-label="Fabric category">
        {(focus ? focus.tabs : (CATEGORIES as readonly Tab[])).map((c) => {
          const n = list?.filter((s) => inTab(c.v, s)).length;
          if (list && !n) return null;
          return (
            <button key={c.v} type="button" role="radio" aria-checked={cat === c.v} onClick={() => setCat(c.v)}>
              {c.en} <span lang="ml">{c.ml}</span> {list && <span className="n">{n}</span>}
            </button>
          );
        })}
      </div>
      {focus && (
        <p className="muted mt-s">
          Showing {focus.label.toLowerCase()} only.{" "}
          <a
            href="/catalogues/"
            onClick={(e) => {
              e.preventDefault();
              setFocus(null);
              setCat("all");
              window.history.replaceState(null, "", "/catalogues/");
            }}
          >
            See all fabrics
          </a>
        </p>
      )}

      <div className="cat-tools">
        <label className="cat-field">
          <span>Range</span>
          <select value={range} onChange={(e) => setRange(e.target.value)} disabled={!list}>
            <option value="all">All ranges ({inCat.length})</option>
            {ranges.map(([r, n]) => (
              <option key={r} value={r}>
                {r} ({n})
              </option>
            ))}
          </select>
        </label>
        <label className="cat-field">
          <span>Search</span>
          <input type="search" inputMode="search" placeholder="e.g. 46018 or Oxford" value={q} onChange={(e) => setQ(e.target.value)} disabled={!list} />
        </label>
        {list && (
          <p className="cat-count" aria-live="polite">
            {filtered.length.toLocaleString("en-IN")} fabric{filtered.length === 1 ? "" : "s"}
          </p>
        )}
      </div>

      <ul className="cat-grid" aria-busy={!list}>
        {!list &&
          Array.from({ length: 18 }, (_, i) => (
            <li key={i} className="cat-card skeleton" aria-hidden="true">
              <span className="cat-img" />
              <span className="fab-line" />
            </li>
          ))}
        {page.map((s, i) => (
          <li key={s.ref} className="cat-card">
            <button type="button" className="cat-open" onClick={() => setOpen(i)} aria-label={`${s.range} ${title(s)} — view`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="cat-img" src={s.thumb} alt={`${s.range} fabric ${title(s)}`} loading="lazy" decoding="async" />
            </button>
            <div className="cat-body">
              <span className="cat-no">{title(s)}</span>
              <span className="cat-range">{s.range}</span>
            </div>
          </li>
        ))}
      </ul>

      {list && filtered.length === 0 && <p className="muted mt-s">No fabric matches — try another number or range.</p>}

      {list && shown < filtered.length && (
        <div className="cat-more">
          <button type="button" className="btn ghost" onClick={() => setShown((n) => n + PAGE * 2)}>
            Show more fabrics <span className="muted">({(filtered.length - shown).toLocaleString("en-IN")} more)</span>
          </button>
        </div>
      )}

      {cur && open !== null && (
        <div className="fab-modal" role="dialog" aria-modal="true" aria-label={`${cur.range} ${title(cur)}`} onClick={() => setOpen(null)}>
          <div className="fab-sheet cat-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="cat-sheet-img">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={cur.image} alt={`${cur.range} fabric ${title(cur)}`} />
              <button type="button" className="cat-nav prev" onClick={() => setOpen(Math.max(0, open - 1))} disabled={open === 0} aria-label="Previous fabric">
                ‹
              </button>
              <button type="button" className="cat-nav next" onClick={() => setOpen(Math.min(filtered.length - 1, open + 1))} disabled={open === filtered.length - 1} aria-label="Next fabric">
                ›
              </button>
            </div>
            <div className="fab-sheet-body">
              <span className="fab-code">
                {cur.category} · Ref {cur.ref}
              </span>
              <h3>
                {cur.range} — {title(cur)}
              </h3>
              <p className="cat-zoom" data-testid="zoom-note">
                {cur.plain ? <><b>Plain cloth</b> — one solid colour. </> : null}
                Close-up photo: the cloth is magnified, so the weave looks bigger than it does in your hand
                {cur.plain ? " — it is not a design." : "."}
                <span lang="ml" className="ml-line">
                  {cur.plain ? "ഇത് പ്ലെയിൻ തുണിയാണ്. " : ""}തുണി സൂം ചെയ്ത ചിത്രമാണ്, അതുകൊണ്ട് ഇഴ വലുതായി കാണും{cur.plain ? " — ഡിസൈൻ അല്ല." : "."}
                </span>
              </p>
              <p className="muted small">Ordered from our supplier on request. Price and delivery time confirmed on enquiry. Colours on screen can differ slightly from the cloth.</p>
              <div className="actions">
                <a className="btn gold" href={ask(cur)} target="_blank" rel="noopener" data-testid="ask-swatch">
                  Ask about this fabric
                </a>
              </div>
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
