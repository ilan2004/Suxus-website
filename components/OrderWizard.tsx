"use client";

import { useEffect, useState } from "react";
import { MeasureDiagram } from "@/components/MeasureDiagram";
import { ERP_URL, waLink } from "@/lib/site";
import { COUNTRIES, OTHER, countryOf, e164, postalOk } from "@/lib/countries";
import { amount, DEFAULT_LENGTHS, garmentsIn, lengthNote, oneLength, r1, type Lengths } from "@/lib/length";
import { LengthInput } from "./LengthInput";
import { convert, fieldsFor, fmt, inRange, type Field, type Garment, type HemShape, type PantModel, type PantStyle, type PocketChoice, DEFAULT_PANT_STYLE, type SleeveType, type Unit } from "@/lib/order";

type Fabric = { code: string; name: string; colour: string | null; pattern: string | null; kind: "Shirting" | "Suiting"; rate: number; thumb: string | null; photo: string | null; unit?: "metre" | "piece"; pieceMtr?: number | null; available?: number; cut?: "shirt" | "trouser" | null };
/** the price as the shop sells it: per metre, or per piece (with its length) */
const perUnit = (f: Fabric) => (f.unit === "piece" ? (f.pieceMtr ? `for a ${f.pieceMtr} m piece` : "a piece") : "/ metre");
type Step = "what" | "fabric" | "style" | "measure" | "contact" | "review" | "done";
const STEPS: { s: Step; en: string; ml: string }[] = [
  { s: "what", en: "Garment", ml: "വസ്ത്രം" },
  { s: "fabric", en: "Fabric", ml: "തുണി" },
  { s: "style", en: "Style", ml: "സ്റ്റൈൽ" },
  { s: "measure", en: "Measure", ml: "അളവ്" },
  { s: "contact", en: "Address", ml: "വിലാസം" },
  { s: "review", en: "Check", ml: "പരിശോധിക്കുക" },
];

type Draft = {
  shirt: boolean;
  pant: boolean;
  shirtQty: number;
  pantQty: number;
  shirtFabric: string | null;
  pantFabric: string | null;
  /** metres of cloth for all the shirts / pants together; null = the usual length for each */
  shirtMtr: number | null;
  pantMtr: number | null;
  sleeve: SleeveType;
  pocket: PocketChoice;
  hem: HemShape;
  model: PantModel;
  pantStyle: PantStyle;
  unit: Unit;
  m: Record<string, string>;
  name: string;
  phone: string;
  address: string;
  pincode: string;
  /** ISO code from lib/countries ("IN", "SA", …; "XX" = other) */
  country: string;
  /** dialing code typed for "Other country" */
  otherDial: string;
  otherCountry: string;
  city: string;
  note: string;
};
const EMPTY: Draft = { shirt: true, pant: false, shirtQty: 1, pantQty: 1, shirtFabric: null, pantFabric: null, shirtMtr: null, pantMtr: null, sleeve: "full", pocket: "one", hem: "curved", model: "Regular", pantStyle: DEFAULT_PANT_STYLE, unit: "in", m: {}, name: "", phone: "", address: "", pincode: "", country: "IN", otherDial: "", otherCountry: "", city: "", note: "" };
const DRAFT_KEY = "suxus_order_draft";

const mk = (g: Garment, k: string) => `${g}.${k}`;
const parse = (s: string | undefined) => {
  const n = Number((s ?? "").replace(",", ".").trim());
  return s && Number.isFinite(n) && n > 0 ? n : null;
};

/** ¼-inch steps across the field's range (plus the current value if it falls between). */
function inchOptions(f: Field, current: string) {
  const out: string[] = [];
  for (let v = f.range[0]; v <= f.range[1] + 1e-9; v += 0.25) out.push(String(Math.round(v * 100) / 100));
  if (current && !out.includes(current)) out.push(current);
  return out.sort((a, b) => Number(a) - Number(b));
}
/** 11.25 → "11¼", 11.5 → "11½", 11.75 → "11¾" */
function inchLabel(n: number) {
  const whole = Math.floor(n + 1e-9);
  const frac = Math.round((n - whole) * 100);
  const f = frac === 25 ? "¼" : frac === 50 ? "½" : frac === 75 ? "¾" : frac ? `.${frac}` : "";
  return `${whole}${f}`;
}

export function OrderWizard() {
  const [d, setD] = useState<Draft>(EMPTY);
  const [step, setStep] = useState<Step>("what");
  const [fabrics, setFabrics] = useState<Fabric[] | null>(null);
  const [lengths, setLengths] = useState<Lengths>(DEFAULT_LENGTHS);
  const [fabErr, setFabErr] = useState(false);
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [orderNo, setOrderNo] = useState<number | null>(null);
  const [hp, setHp] = useState("");

  // a half-filled order survives a reload (this phone only)
  useEffect(() => {
    try {
      const s = localStorage.getItem(DRAFT_KEY);
      if (s) {
        const old = { ...EMPTY, ...JSON.parse(s) } as Draft;
        // measurements are chosen in inches now: an older draft typed in cm (or 11.37) moves to the nearest ¼ inch
        const m = Object.fromEntries(
          Object.entries(old.m).map(([k, v]) => {
            const n = parse(v);
            return [k, n == null ? "" : String(Math.round(convert(n, old.unit, "in") * 4) / 4)];
          }),
        );
        setD({ ...old, unit: "in", m });
      }
    } catch {
      /* private window */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch {
      /* private window */
    }
  }, [d]);
  useEffect(() => {
    fetch(`${ERP_URL}/api/public/fabrics`)
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) return setFabErr(true);
        // cloth by the metre, then cloth in pieces — both can be stitched
        const all: Fabric[] = [...(j.fabrics ?? []), ...(j.pieces ?? []).map((x: Fabric) => ({ ...x, unit: "piece" as const }))];
        setFabrics(all);
        // "Order this fabric" from the fabrics page: that cloth is already chosen for its garment
        const ask = new URLSearchParams(window.location.search);
        const want = ask.get("fabric");
        const l: Lengths = j.lengths ?? DEFAULT_LENGTHS;
        setLengths(l);
        const f = all.find((x) => x.code === want);
        if (f) {
          // the length chosen on the fabrics page comes along (enough for two = two garments)
          const m = f.unit === "piece" ? 0 : r1(Number(ask.get("m")) || 0);
          const one = oneLength(f, l);
          const mtr = m > 0 ? Math.min(m, f.available ?? m) : null;
          const n = mtr && one ? Math.min(5, Math.max(1, garmentsIn(mtr, one))) : 1;
          setD((x) => (f.kind === "Suiting" ? { ...x, shirt: false, pant: true, pantFabric: f.code, pantMtr: mtr, pantQty: n } : { ...x, shirt: true, pant: false, shirtFabric: f.code, shirtMtr: mtr, shirtQty: n }));
          setStep("fabric");
        }
      })
      .catch(() => setFabErr(true));
  }, []);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTried(false);
  }, [step]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const garments: Garment[] = [...(d.shirt ? (["Shirt"] as const) : []), ...(d.pant ? (["Pant"] as const) : [])];
  const fields = garments.flatMap((g) => fieldsFor(g, d.sleeve));
  const fab = (code: string | null) => fabrics?.find((f) => f.code === code) ?? null;

  const qtyOf = (g: Garment) => (g === "Shirt" ? d.shirtQty : d.pantQty);
  /** Metres of cloth for this garment's order: as chosen, else the usual length × how many — never more than is left. Null = pieces, or still to be chosen. */
  const metresOf = (g: Garment): number | null => {
    const f = fab(g === "Shirt" ? d.shirtFabric : d.pantFabric);
    if (!f || f.unit === "piece") return null;
    const one = oneLength(f, lengths);
    const m = (g === "Shirt" ? d.shirtMtr : d.pantMtr) ?? (one ? r1(one * qtyOf(g)) : null);
    return m && Math.min(m, f.available ?? m);
  };
  /** "1.3 m – one trouser · ₹1,989", "1 piece · ₹450" */
  const clothText = (g: Garment) => {
    const f = fab(g === "Shirt" ? d.shirtFabric : d.pantFabric);
    const n = f?.unit === "piece" ? qtyOf(g) : metresOf(g);
    if (!f || !n) return "";
    return `${amount(f, n)}${f.rate > 0 ? ` · ₹${(Math.round(n * f.rate * 100) / 100).toLocaleString("en-IN")}` : ""}`;
  };

  const bad = (f: Field) => {
    const v = parse(d.m[mk(f.garment, f.key)]);
    if (v == null) return f.optional ? null : "missing";
    return !inRange(f, v, d.unit) ? "range" : null;
  };
  const okStep = (s: Step): boolean => {
    if (s === "what") return d.shirt || d.pant;
    if (s === "fabric") return garments.every((g) => {
      const f = fab(g === "Shirt" ? d.shirtFabric : d.pantFabric);
      return !!f && (f.unit === "piece" || !!metresOf(g));
    });
    if (s === "style") return true;
    if (s === "measure") return fields.every((f) => !bad(f));
    if (s === "contact") return !contactProblem();
    return true;
  };
  // Contact: checked by the chosen country (India keeps the 10-digit number and 6-digit PIN code)
  const ctry = countryOf(d.country);
  const phoneE164 = e164(ctry, d.phone, d.otherDial);
  const contactProblem = (): string | null => {
    if (d.name.trim().length < 2) return "name";
    if (d.country === "XX" && d.otherCountry.trim().length < 2) return "country";
    if (!phoneE164) return "phone";
    if (d.country !== "IN" && d.city.trim().length < 2) return "city";
    if (d.address.trim().length < (d.country === "IN" ? 10 : 6)) return "address";
    if (!postalOk(ctry, d.pincode)) return "postal";
    return null;
  };
  const countryName = d.country === "XX" ? d.otherCountry.trim() : ctry.name;
  /** The address block as the courier needs it: street / area, city, country (India: as typed). */
  const fullAddress = d.country === "IN" ? d.address.trim() : [d.address.trim(), d.city.trim(), countryName].filter(Boolean).join(", ");
  const idx = STEPS.findIndex((x) => x.s === step);
  const next = () => {
    if (!okStep(step)) return setTried(true);
    setStep(STEPS[idx + 1].s);
  };
  const back = () => idx > 0 && setStep(STEPS[idx - 1].s);


  const submit = async () => {
    setSending(true);
    setSendErr(null);
    const nums = (g: Garment) => Object.fromEntries(fieldsFor(g, d.sleeve).flatMap((f) => (parse(d.m[mk(g, f.key)]) == null ? [] : [[f.key, parse(d.m[mk(g, f.key)])]])));
    const items = [
      ...(d.shirt ? [{ garment: "Shirt", fabricCode: d.shirtFabric, qty: d.shirtQty, metres: metresOf("Shirt") ?? undefined, sleeve: d.sleeve, pocket: d.pocket, hem: d.hem, m: nums("Shirt") }] : []),
      ...(d.pant ? [{ garment: "Pant", fabricCode: d.pantFabric, qty: d.pantQty, metres: metresOf("Pant") ?? undefined, model: d.model, style: d.pantStyle, m: nums("Pant") }] : []),
    ];
    try {
      const r = await fetch(`${ERP_URL}/api/public/web-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: d.name.trim(), phone: phoneE164, country: d.country, countryName, city: d.city.trim() || undefined, address: fullAddress, pincode: d.pincode.trim(), note: d.note.trim() || undefined, unit: d.unit, items, website: hp }),
      });
      const j = await r.json();
      if (!j.ok) {
        setSendErr(
          j.error === "fabric"
            ? "One of the fabrics has just gone out of stock — please choose another. തിരഞ്ഞെടുത്ത തുണി ഇപ്പോൾ സ്റ്റോക്കിലില്ല."
            : j.error === "stock"
              ? `Only ${j.left} m of ${items[j.item]?.fabricCode ?? "this fabric"} left now — please change the length. ഇത്രയും തുണി ഇപ്പോൾ സ്റ്റോക്കിലില്ല.`
            : j.error === "limit"
              ? "Too many orders from this network today — please WhatsApp us. ദയവായി WhatsApp ചെയ്യുക."
              : "Please check your details and try again. വിവരങ്ങൾ ഒന്നുകൂടി പരിശോധിക്കുക.",
        );
        if (j.error === "fabric" || j.error === "stock") setStep("fabric");
        return;
      }
      setOrderNo(j.id);
      setStep("done");
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* private window */
      }
    } catch {
      setSendErr("Could not send — check your internet and try again. ഇന്റർനെറ്റ് പരിശോധിച്ച് വീണ്ടും ശ്രമിക്കുക.");
    } finally {
      setSending(false);
    }
  };

  if (step === "done")
    return (
      <div className="ow-done" data-testid="order-done">
        <span className="label">Order received</span>
        <h2>Thank you, {d.name.split(" ")[0]}.</h2>
        <p className="ml-line" lang="ml">
          നിങ്ങളുടെ ഓർഡർ കിട്ടി. ഞങ്ങൾ ഉടൻ വിളിച്ച് വിലയും അളവും ഉറപ്പിക്കും.
        </p>
        <p className="mt-s">
          Your order number is <b>#{orderNo}</b>. We will call or WhatsApp you to confirm the price and your measurements, then send it by courier.
        </p>
        <div className="actions mt-m">
          <a className="btn gold" href={waLink(`SUXUS | Heritage Tailor — my website order #${orderNo}: ${garments.map((g) => `${qtyOf(g)} ${g.toLowerCase()}${qtyOf(g) > 1 ? "s" : ""}, ${g === "Shirt" ? d.shirtFabric : d.pantFabric} ${clothText(g).split(" · ")[0]}`).join("; ")}`)} target="_blank" rel="noopener">
            WhatsApp us about order #{orderNo}
          </a>
        </div>
      </div>
    );

  return (
    <div className="ow">
      <ol className="ow-steps" aria-label="Order steps">
        {STEPS.map((x, i) => (
          <li key={x.s} aria-current={x.s === step ? "step" : undefined} className={i < idx ? "done" : undefined}>
            <span className="n">{i + 1}</span>
            <span className="t">{x.en}</span>
          </li>
        ))}
      </ol>

      {step === "what" && (
        <section className="ow-panel" data-testid="step-what">
          <h2>What would you like stitched?</h2>
          <p className="ml-line" lang="ml">
            എന്ത് തയ്ക്കണം?
          </p>
          <div className="ow-choices">
            {(
              [
                ["shirt", "Shirt", "ഷർട്ട്"],
                ["pant", "Pant", "പാന്റ്"],
              ] as const
            ).map(([k, en, ml]) => (
              <div key={k} className={`ow-choice${d[k] ? " on" : ""}`}>
                <button type="button" onClick={() => set(k, !d[k])} aria-pressed={d[k]} data-testid={`pick-${k}`}>
                  <span className="tick" aria-hidden="true">
                    {d[k] ? "✓" : ""}
                  </span>
                  <b>{en}</b> <span lang="ml">{ml}</span>
                </button>
                {d[k] && (
                  <label className="ow-qty">
                    How many{" "}
                    <select value={k === "shirt" ? d.shirtQty : d.pantQty} onChange={(e) => setD((x) => (k === "shirt" ? { ...x, shirtQty: Number(e.target.value), shirtMtr: null } : { ...x, pantQty: Number(e.target.value), pantMtr: null }))}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            ))}
          </div>
          {tried && !okStep("what") && <p className="ow-err">Choose a shirt, a pant or both.</p>}
        </section>
      )}

      {step === "fabric" && (
        <section className="ow-panel" data-testid="step-fabric">
          <h2>Choose the fabric</h2>
          <p className="ml-line" lang="ml">
            ഞങ്ങളുടെ സ്റ്റോക്കിലുള്ള തുണി തിരഞ്ഞെടുക്കുക.
          </p>
          {fabErr && <p className="ow-err">Could not load the fabrics. Please try again in a minute, or WhatsApp us.</p>}
          {!fabrics && !fabErr && <p className="muted">Loading today&apos;s fabrics…</p>}
          {fabrics &&
            garments.map((g) => {
              const list = fabrics.filter((f) => (g === "Shirt" ? f.kind === "Shirting" : f.kind === "Suiting"));
              const chosen = g === "Shirt" ? d.shirtFabric : d.pantFabric;
              return (
                <div key={g} className="ow-fabgroup">
                  <h3>
                    {g === "Shirt" ? "Shirt fabric" : "Pant fabric"} <span lang="ml">{g === "Shirt" ? "ഷർട്ട് തുണി" : "പാന്റ് തുണി"}</span>
                  </h3>
                  {fab(chosen) && (
                    <div className="ow-cloth" data-testid={`cloth-${g}`}>
                      <b>{chosen}</b>
                      {fab(chosen)!.unit === "piece" ? (
                        <span>
                          {clothText(g)}
                          {qtyOf(g) > (fab(chosen)!.available ?? qtyOf(g)) ? ` — only ${fab(chosen)!.available} left` : ""}
                        </span>
                      ) : (
                        <>
                          <span>{metresOf(g) ? "Length" : "Choose length"}</span>
                          <LengthInput value={metresOf(g)} max={fab(chosen)!.available ?? 100} label={`Metres for the ${g.toLowerCase()}`} onChange={(q) => set(g === "Shirt" ? "shirtMtr" : "pantMtr", q)} />
                          <span className="muted">{lengthNote(fab(chosen)!, lengths, metresOf(g))}</span>
                          {metresOf(g) && fab(chosen)!.rate > 0 ? <b>{clothText(g).split(" · ")[1]}</b> : null}
                        </>
                      )}
                    </div>
                  )}
                  {list.length === 0 ? (
                    <p className="muted">None in stock right now — please WhatsApp us.</p>
                  ) : (
                    <ul className="fab-grid">
                      {list.map((f) => (
                        <li key={f.code} className={`fab-card ow-fab${chosen === f.code ? " on" : ""}`}>
                          <button type="button" className="fab-open" onClick={() => chosen !== f.code && setD((x) => (g === "Shirt" ? { ...x, shirtFabric: f.code, shirtMtr: null } : { ...x, pantFabric: f.code, pantMtr: null }))} aria-pressed={chosen === f.code} data-testid={`fab-${f.code}`}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img className="fab-img" src={f.thumb ?? f.photo ?? ""} alt={`${f.name} fabric`} loading="lazy" />
                            {chosen === f.code && <span className="fab-kind">✓ Chosen</span>}
                          </button>
                          <div className="fab-body">
                            <span className="fab-code">{f.code}</span>
                            <h3>{f.name}</h3>
                            <p className="fab-rate">{f.rate > 0 ? <>₹{f.rate.toLocaleString("en-IN")} <span>{perUnit(f)}</span></> : <span>Ask for the rate</span>}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          {tried && !okStep("fabric") && <p className="ow-err">{garments.every((g) => fab(g === "Shirt" ? d.shirtFabric : d.pantFabric)) ? "Choose the length." : "Choose a fabric for each garment."}</p>}
        </section>
      )}

      {step === "style" && (
        <section className="ow-panel" data-testid="step-style">
          <h2>Style</h2>
          {d.shirt && (
            <>
              <h3 className="mt-s">
                Shirt sleeve <span lang="ml">കൈ</span>
              </h3>
              <Chips
                value={d.sleeve}
                onChange={(v) => set("sleeve", v)}
                items={[
                  ["full", "Full sleeve", "ഫുൾ കൈ"],
                  ["half", "Half sleeve", "ഹാഫ് കൈ"],
                ]}
                testid="sleeve"
              />
              <h3 className="mt-s">
                Pocket <span lang="ml">പോക്കറ്റ്</span>
              </h3>
              <Chips
                value={d.pocket}
                onChange={(v) => set("pocket", v)}
                items={[
                  ["none", "No pocket", "ഇല്ല"],
                  ["one", "One (left)", "ഒന്ന് (ഇടത്)"],
                  ["two", "Two, flap & button", "രണ്ട് — ഫ്ലാപ്പും ബട്ടണും"],
                ]}
                testid="pocket"
              />
              <h3 className="mt-s">
                Bottom of the shirt <span lang="ml">ഷർട്ടിന്റെ താഴെ ഭാഗം</span>
              </h3>
              <Chips
                value={d.hem}
                onChange={(v) => set("hem", v)}
                items={[
                  ["curved", "Curved — sides cut up, front & back lower", "വശം കയറി ഇറങ്ങിയത്"],
                  ["straight", "Straight", "നേരെ (സ്ട്രെയ്റ്റ്)"],
                ]}
                testid="hem"
              />
            </>
          )}
          {d.pant && (
            <>
              <PantStyleSection
                style={d.pantStyle}
                model={d.model}
                onStyle={(s) => set("pantStyle", { ...d.pantStyle, ...s })}
                onModel={(m) => set("model", m)}
              />
            </>
          )}
        </section>
      )}

      {step === "measure" && (
        <section className="ow-panel" data-testid="step-measure">
          <div className="ow-rule">
            <b>Measure your best-fitting {garments.map((g) => g.toLowerCase()).join(" and ")} — not your body.</b>
            <p lang="ml">
              ശരീരത്തിൽ ടേപ്പ് ചുറ്റിയല്ല അളക്കേണ്ടത്. നിങ്ങൾക്ക് നന്നായി ഫിറ്റ് ആകുന്ന പഴയ {d.shirt ? "ഷർട്ട്" : ""}
              {d.shirt && d.pant ? " / " : ""}
              {d.pant ? "പാന്റ്" : ""} ബട്ടൺ ഇട്ട് നിരപ്പായ പ്രതലത്തിൽ വിരിച്ച്, ചിത്രത്തിലെ ചുവന്ന അമ്പടയാളം പോലെ അളക്കുക.
            </p>
          </div>
          <p className="ow-inch" data-testid="unit-inch">
            All measurements in <b>inches</b> — choose from the list. <span lang="ml">എല്ലാ അളവും ഇഞ്ചിൽ — ലിസ്റ്റിൽ നിന്ന് തിരഞ്ഞെടുക്കുക.</span>
          </p>
          {garments.map((g) => (
            <div key={g}>
              <h3 className="ow-ghead">
                {g === "Shirt" ? `Shirt — ${d.sleeve === "full" ? "full" : "half"} sleeve` : `Pant — ${d.model}`} <span lang="ml">{g === "Shirt" ? "ഷർട്ട്" : "പാന്റ്"}</span>
              </h3>
              <div className="ow-cards">
                {fieldsFor(g, d.sleeve).map((f, i) => {
                  const raw = d.m[mk(g, f.key)] ?? "";
                  const v = parse(raw);
                  const err = tried ? bad(f) : v != null && !inRange(f, v, d.unit) ? "range" : null;
                  return (
                    <article key={f.key} className={`ow-card${err ? " err" : ""}`} data-testid={`card-${g}-${f.key}`}>
                      <GuidePic f={f} num={i + 1} diagram={g === "Shirt" && d.sleeve === "half" ? (f.diagram === "shirtFront" ? "shirtHalf" : f.diagram === "shirtBack" ? "shirtBackHalf" : f.diagram) : f.diagram} />
                      <div className="ow-info">
                        <span className="ow-num">{String(i + 1).padStart(2, "0")}</span>
                        <h4>
                          {f.en} <span lang="ml">{f.ml}</span>
                        </h4>
                        <p className="ow-se">
                          <span className="s">Start</span> {f.start.en} · <span lang="ml">{f.start.ml}</span>
                        </p>
                        <p className="ow-se">
                          <span className="e">End</span> {f.end.en} · <span lang="ml">{f.end.ml}</span>
                        </p>
                        <p className="ow-how" lang="ml">
                          {f.how}
                        </p>
                        <label className="ow-input">
                          <select
                            value={raw}
                            onChange={(e) => setD((x) => ({ ...x, m: { ...x.m, [mk(g, f.key)]: e.target.value } }))}
                            aria-label={`${f.en} in inches`}
                            data-testid={`in-${g}-${f.key}`}
                            className={raw ? "" : "empty"}
                          >
                            <option value="">{f.optional ? "— skip / ഒഴിവാക്കാം —" : "Select · തിരഞ്ഞെടുക്കുക"}</option>
                            {inchOptions(f, raw).map((o) => (
                              <option key={o} value={o}>
                                {inchLabel(Number(o))}″
                              </option>
                            ))}
                          </select>
                          <span>inch</span>
                        </label>
                        {f.calc && v != null && !err && (
                          <p className="ow-calc" data-testid={`calc-${g}-${f.key}`}>
                            {f.calc.label}: <b>{fmt(f.calc.of(v, d.unit))} {d.unit === "in" ? "inch" : "cm"}</b>
                          </p>
                        )}
                        {err === "missing" && <p className="ow-err">Please enter this measurement.</p>}
                        {err === "range" && <p className="ow-err">This looks too {v != null && v < convert(f.range[0], "in", d.unit) ? "small" : "big"} — please measure again (unit: {d.unit === "in" ? "inches" : "cm"}).</p>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      )}

      {step === "contact" && (
        <section className="ow-panel" data-testid="step-contact">
          <h2>Where should we send it?</h2>
          <p className="ml-line" lang="ml">
            കൊറിയർ അയയ്ക്കാനുള്ള വിലാസം.
          </p>
          <div className="ow-form">
            <label>
              Name <span lang="ml">പേര്</span>
              <input value={d.name} onChange={(e) => set("name", e.target.value)} autoComplete="name" maxLength={80} data-testid="c-name" />
            </label>
            <label>
              Country <span lang="ml">രാജ്യം</span>
              <select value={d.country} onChange={(e) => setD((x) => ({ ...x, country: e.target.value, pincode: "" }))} autoComplete="country" data-testid="c-country">
                {COUNTRIES.map((c) => (
                  <option key={c.iso} value={c.iso}>
                    {c.flag} {c.name} (+{c.dial})
                  </option>
                ))}
                <option value="XX">
                  {OTHER.flag} {OTHER.name}
                </option>
              </select>
            </label>
            {d.country === "XX" && (
              <label>
                Country name <span lang="ml">രാജ്യത്തിന്റെ പേര്</span>
                <input value={d.otherCountry} onChange={(e) => set("otherCountry", e.target.value)} maxLength={60} data-testid="c-other-country" />
              </label>
            )}
            <label>
              Phone / WhatsApp <span lang="ml">ഫോൺ</span>
              <span className="ow-phone">
                {d.country === "XX" ? (
                  <input className="ow-dial-in" value={d.otherDial} onChange={(e) => set("otherDial", e.target.value.replace(/[^\d+]/g, ""))} inputMode="tel" placeholder="+code" maxLength={5} aria-label="Country dialing code" data-testid="c-dial" />
                ) : (
                  <span className="ow-dial" data-testid="c-dial-fixed">
                    {ctry.flag} +{ctry.dial}
                  </span>
                )}
                <input value={d.phone} onChange={(e) => set("phone", e.target.value)} inputMode="tel" autoComplete="tel-national" maxLength={18} placeholder={ctry.phoneHint} data-testid="c-phone" />
              </span>
            </label>
            {d.country !== "IN" && (
              <label>
                City <span lang="ml">നഗരം</span>
                <input value={d.city} onChange={(e) => set("city", e.target.value)} autoComplete="address-level2" maxLength={80} data-testid="c-city" />
              </label>
            )}
            <label className="wide">
              {d.country === "IN" ? "Address — house, street, place, district" : "Address — building / flat, street, area"} <span lang="ml">വിലാസം</span>
              <textarea value={d.address} onChange={(e) => set("address", e.target.value)} rows={3} autoComplete="street-address" maxLength={400} data-testid="c-address" />
            </label>
            {ctry.postal && (
              <label>
                {ctry.postal.label}
                {!ctry.postal.required && <span lang="ml"> (optional)</span>}
                <input value={d.pincode} onChange={(e) => set("pincode", e.target.value)} inputMode={/\[A-Za-z/.test(ctry.postal.re.source) ? "text" : "numeric"} autoComplete="postal-code" maxLength={10} placeholder={ctry.postal.hint} data-testid="c-pin" />
              </label>
            )}
            <label className="wide">
              Anything else? (optional) <span lang="ml">മറ്റെന്തെങ്കിലും</span>
              <textarea value={d.note} onChange={(e) => set("note", e.target.value)} rows={2} maxLength={400} />
            </label>
            <label className="ow-hp" aria-hidden="true">
              Website
              <input tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} />
            </label>
          </div>
          {tried && contactProblem() && (
            <p className="ow-err" data-testid="c-error">
              {
                {
                  name: "Please enter your name. · പേര് നൽകുക.",
                  country: "Please type your country. · രാജ്യം നൽകുക.",
                  phone: `Please check the phone number — ${d.country === "XX" ? "dialing code and number" : `${ctry.name}: ${ctry.phoneHint}`}. · ഫോൺ നമ്പർ പരിശോധിക്കുക.`,
                  city: "Please enter your city. · നഗരം നൽകുക.",
                  address: "Please enter the full address. · മുഴുവൻ വിലാസം നൽകുക.",
                  postal: `${ctry.postal?.label ?? "Postal code"}: ${ctry.postal?.hint ?? ""}. · ${d.country === "IN" ? "6 അക്ക PIN code" : "പോസ്റ്റൽ കോഡ്"} പരിശോധിക്കുക.`,
                }[contactProblem()!]
              }
            </p>
          )}
        </section>
      )}

      {step === "review" && (
        <section className="ow-panel" data-testid="step-review">
          <h2>Check your order</h2>
          <p className="ml-line" lang="ml">
            ഓർഡർ ഒന്ന് പരിശോധിക്കുക. തിരുത്താൻ &quot;Change&quot; അമർത്തുക.
          </p>
          {garments.map((g) => {
            const f = fab(g === "Shirt" ? d.shirtFabric : d.pantFabric);
            return (
              <div key={g} className="ow-review">
                <h3>
                  {(g === "Shirt" ? d.shirtQty : d.pantQty) > 1 ? `${g === "Shirt" ? d.shirtQty : d.pantQty} × ` : ""}
                  {g === "Shirt" ? `Shirt — ${d.sleeve} sleeve, pocket: ${d.pocket === "two" ? "two with flap & button" : d.pocket === "one" ? "one (left)" : "none"}, bottom: ${d.hem}` : `Pant — ${pantStyleText(d.model, d.pantStyle)}`}{" "}
                  <button type="button" className="ow-link" onClick={() => setStep("style")}>
                    Change
                  </button>
                </h3>
                <p>
                  Fabric: <b>{f?.code}</b> {f?.name} {f && f.rate > 0 ? `· ₹${f.rate} ${perUnit(f)}` : ""} · <b data-testid={`review-cloth-${g}`}>{clothText(g)}</b>{" "}
                  <button type="button" className="ow-link" onClick={() => setStep("fabric")}>
                    Change
                  </button>
                </p>
                <table className="ow-table">
                  <tbody>
                    {fieldsFor(g, d.sleeve).map((x, i) => {
                      const v = parse(d.m[mk(g, x.key)]);
                      return (
                        <tr key={x.key}>
                          <td>
                            {i + 1}. {x.en} <span lang="ml">{x.ml}</span>
                          </td>
                          <td>
                            {v != null ? `${fmt(v)} ${d.unit}` : "—"}
                            {x.calc && v != null ? ` → ${fmt(x.calc.of(v, d.unit))}` : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <button type="button" className="ow-link" onClick={() => setStep("measure")}>
                  Change measurements
                </button>
              </div>
            );
          })}
          <div className="ow-review">
            <h3>
              Send to{" "}
              <button type="button" className="ow-link" onClick={() => setStep("contact")}>
                Change
              </button>
            </h3>
            <p>
              <b>{d.name}</b> · {phoneE164 ?? d.phone}
              <br />
              {fullAddress}
              {d.pincode.trim() ? `, ${ctry.postal?.label ?? "PIN"} ${d.pincode.trim()}` : ""}
            </p>
          </div>
          <p className="muted small">No payment now. We will call or WhatsApp you to confirm the price (fabric + stitching + courier) before we cut the cloth.</p>
          <p className="muted small">
            Clothes stitched to your measurements cannot be returned, but we correct our mistakes free. See <a href="/returns/">Returns &amp; refund</a>. <span lang="ml">നിങ്ങളുടെ അളവിൽ തയ്ച്ച വസ്ത്രം തിരിച്ചെടുക്കില്ല.</span>
          </p>
          {sendErr && <p className="ow-err">{sendErr}</p>}
        </section>
      )}

      <div className="ow-nav">
        {idx > 0 && (
          <button type="button" className="btn ghost" onClick={back}>
            Back
          </button>
        )}
        {step !== "review" ? (
          <button type="button" className="btn" onClick={next} data-testid="next">
            Next — {STEPS[idx + 1]?.en}
          </button>
        ) : (
          <button type="button" className="btn gold" onClick={() => void submit()} disabled={sending} data-testid="send">
            {sending ? "Sending…" : "Place the order"}
          </button>
        )}
      </div>
    </div>
  );
}

function Chips<T extends string>({ value, onChange, items, testid }: { value: T; onChange: (v: T) => void; items: [T, string, string][]; testid: string }) {
  return (
    <div className="ow-chips" role="radiogroup" data-testid={testid}>
      {items.map(([v, en, ml]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} data-value={v}>
          {en} <span lang="ml">{ml}</span>
        </button>
      ))}
    </div>
  );
}


/** The reference photo of the measurement (when there is one) and our drawing, one tap apart. */
function GuidePic({ f, num, diagram }: { f: Field; num: number; diagram: Field["diagram"] }) {
  const [drawing, setDrawing] = useState(!f.photo);
  return (
    <div className="ow-pic">
      {!drawing && f.photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={f.photo} alt={`${f.en} — how to measure`} className="ow-photo" loading="lazy" />
      ) : (
        <MeasureDiagram diagram={diagram} field={f.key} num={num} />
      )}
      {f.photo && (
        <div className="ow-pictabs" role="tablist">
          <button type="button" role="tab" aria-selected={!drawing} onClick={() => setDrawing(false)} data-testid={`photo-${f.key}`}>
            Photo <span lang="ml">ഫോട്ടോ</span>
          </button>
          <button type="button" role="tab" aria-selected={drawing} onClick={() => setDrawing(true)}>
            Drawing <span lang="ml">ചിത്രം</span>
          </button>
        </div>
      )}
    </div>
  );
}

const CLOSURES: { v: PantStyle["closure"]; en: string; ml: string; note: string; photos: string[] }[] = [
  { v: "tab", en: "Extended tab — button + hook", ml: "എക്സ്റ്റൻഡഡ് ടാബ് — ബട്ടൺ + ഹുക്ക്", note: "SUXUS standard: 1 outer button on the tab, inside 1 hook & bar + 1 jigger button, zip fly", photos: ["/guide/pant-close-tab-outside.jpg", "/guide/pant-close-tab-inside.jpg"] },
  { v: "hookbutton", en: "Hook + button (regular waistband)", ml: "ഹുക്ക് + ബട്ടൺ", note: "Bar + hook + button hole + jigger button", photos: ["/guide/pant-close-hookbutton.jpg"] },
  { v: "button", en: "Button only", ml: "ബട്ടൺ മാത്രം", note: "Simple & widely used", photos: ["/guide/pant-close-button.jpg"] },
  { v: "doublehook", en: "Double hook", ml: "രണ്ട് ഹുക്ക്", note: "Extra hold — formal / heavy fabric", photos: ["/guide/pant-close-doublehook.jpg"] },
  { v: "doublebutton", en: "Double button", ml: "രണ്ട് ബട്ടൺ", note: "Traditional / classic", photos: ["/guide/pant-close-doublebutton.jpg"] },
];

/** "Regular fit · 2 back pockets · slant pocket · extended tab (button + hook) · belt loops · no pleat" */
function pantStyleText(model: PantModel, s: PantStyle) {
  const fit = model === "Loose" ? "Relaxed" : model;
  return [
    `${fit} fit`,
    `${s.backPockets} back pocket${s.backPockets === 1 ? " (right)" : s.backPockets ? "s" : ""}${s.backPockets ? (s.backPocketButton ? " with button" : " without button") : ""}`,
    `${s.frontPocket} front pocket`,
    CLOSURES.find((c) => c.v === s.closure)?.en.toLowerCase(),
    s.beltLoops ? "belt loops" : "no belt loops",
    s.pleats === "none" ? "no pleat" : `${s.pleats} pleat`,
  ].join(" · ");
}

/** Pant style with pictures: back pockets, front pocket, closure, then belt loops, pleats and fit. */
function PantStyleSection({ style: s, model, onStyle, onModel }: { style: PantStyle; model: PantModel; onStyle: (s: Partial<PantStyle>) => void; onModel: (m: PantModel) => void }) {
  return (
    <div className="ow-pstyle" data-testid="pant-style">
      <h3 className="mt-s">
        Back pockets <span lang="ml">പിൻ പോക്കറ്റ്</span>
      </h3>
      <PicChoice
        testid="p-back"
        value={String(s.backPockets)}
        onChange={(v) => onStyle({ backPockets: Number(v) as 0 | 1 | 2 })}
        items={[
          { v: "0", en: "No back pocket", ml: "ഇല്ല", photos: ["/guide/pant-back-0.jpg"] },
          { v: "1", en: "One (right side)", ml: "ഒന്ന് (വലത്)", photos: ["/guide/pant-back-1.jpg"] },
          { v: "2", en: "Two (standard)", ml: "രണ്ട്", photos: ["/guide/pant-back-2.jpg"] },
        ]}
      />
      {s.backPockets > 0 && (
        <Chips
          value={s.backPocketButton ? "yes" : "no"}
          onChange={(v) => onStyle({ backPocketButton: v === "yes" })}
          items={[
            ["no", "Back pocket without button", "ബട്ടൺ ഇല്ല"],
            ["yes", "With button", "ബട്ടൺ ഉള്ളത്"],
          ]}
          testid="p-backbutton"
        />
      )}
      <h3 className="mt-s">
        Front pocket <span lang="ml">മുൻ പോക്കറ്റ്</span>
      </h3>
      <PicChoice
        testid="p-front"
        value={s.frontPocket}
        onChange={(v) => onStyle({ frontPocket: v as PantStyle["frontPocket"] })}
        items={[
          { v: "slant", en: "Slant pocket", ml: "ചരിഞ്ഞ പോക്കറ്റ്", note: "Standard & comfortable", photos: ["/guide/pant-front-slant.jpg"] },
          { v: "straight", en: "Straight pocket", ml: "നേരെയുള്ള പോക്കറ്റ്", note: "Clean & formal", photos: ["/guide/pant-front-straight.jpg"] },
          { v: "jeans", en: "Jeans style pocket", ml: "ജീൻസ് മോഡൽ", note: "Casual look", photos: ["/guide/pant-front-jeans.jpg"] },
        ]}
      />
      <h3 className="mt-s">
        Front closure (waistband) <span lang="ml">മുൻഭാഗം അടയ്ക്കുന്ന രീതി</span>
      </h3>
      <PicChoice testid="p-closure" value={s.closure} onChange={(v) => onStyle({ closure: v as PantStyle["closure"] })} items={CLOSURES} wide />
      <h3 className="mt-s">
        Belt loops <span lang="ml">ബെൽറ്റ് ലൂപ്പ്</span>
      </h3>
      <Chips
        value={s.beltLoops ? "yes" : "no"}
        onChange={(v) => onStyle({ beltLoops: v === "yes" })}
        items={[
          ["yes", "Yes", "വേണം"],
          ["no", "No", "വേണ്ട"],
        ]}
        testid="p-belt"
      />
      <h3 className="mt-s">
        Pleats <span lang="ml">പ്ലീറ്റ്</span>
      </h3>
      <Chips
        value={s.pleats}
        onChange={(v) => onStyle({ pleats: v })}
        items={[
          ["none", "No pleat", "ഇല്ല"],
          ["single", "Single pleat", "ഒന്ന്"],
          ["double", "Double pleat", "രണ്ട്"],
        ]}
        testid="p-pleats"
      />
      <h3 className="mt-s">
        Fit <span lang="ml">ഫിറ്റ്</span>
      </h3>
      <Chips
        value={model}
        onChange={onModel}
        items={[
          ["Regular", "Regular", "റെഗുലർ"],
          ["Slim", "Slim", "സ്ലിം"],
          ["Loose", "Relaxed (loose)", "ലൂസ്"],
        ]}
        testid="model"
      />
    </div>
  );
}

/** Picture cards to choose one (radio). */
function PicChoice({ items, value, onChange, testid, wide }: { items: { v: string; en: string; ml: string; note?: string; photos: string[] }[]; value: string; onChange: (v: string) => void; testid: string; wide?: boolean }) {
  return (
    <div className={`ow-picchoice${wide ? " wide" : ""}`} role="radiogroup" data-testid={testid}>
      {items.map((x) => (
        <button key={x.v} type="button" role="radio" aria-checked={value === x.v} onClick={() => onChange(x.v)} data-value={x.v} className="ow-pc">
          <span className={`ow-pc-imgs n${x.photos.length}`}>
            {x.photos.map((p) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={p} src={p} alt="" loading="lazy" />
            ))}
          </span>
          <span className="ow-pc-text">
            <span className="tick" aria-hidden="true">
              {value === x.v ? "✓" : ""}
            </span>
            <b>{x.en}</b>
            <span lang="ml">{x.ml}</span>
            {x.note && <small>{x.note}</small>}
          </span>
        </button>
      ))}
    </div>
  );
}
