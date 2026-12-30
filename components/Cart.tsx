"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ERP_URL, waLink } from "@/lib/site";
import { deliveryFor, onCartChange, reachesBy, readCart, writeCart, type CartLine, type Delivery } from "@/lib/cart";
import { amount, DEFAULT_LENGTHS, lengthNote, type Lengths } from "@/lib/length";
import { LengthInput } from "./LengthInput";

type Fab = { code: string; name: string; rate: number; unit?: "metre" | "piece"; pieceMtr?: number | null; available?: number; thumb: string | null; mrp?: number | null; kind?: "Shirting" | "Suiting"; cut?: "shirt" | "trouser" | null };

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const ERRORS: Record<string, string> = {
  phone: "Please give a 10-digit Indian mobile number (WhatsApp).",
  invalid: "Please fill in your name, full address and 6-digit PIN code.",
  limit: "Too many orders from this number today — please WhatsApp us.",
  fabric: "One of the fabrics is no longer available — please remove it.",
  qty: "Please check the quantities (metres from 1 m, pieces in whole numbers).",
  server: "Something went wrong — please try again, or WhatsApp us.",
};

/** The cart: fresh prices and stock from the ERP, delivery by PIN code, then the order (checked again by the ERP). */
export function Cart() {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [fabs, setFabs] = useState<Map<string, Fab> | null>(null);
  const [delivery, setDelivery] = useState<Delivery>({ kerala: 60, other: 100, freeKerala: 999, freeOther: 1499 });
  const [lengths, setLengths] = useState<Lengths>(DEFAULT_LENGTHS);
  const [form, setForm] = useState({ name: "", phone: "", address: "", pincode: "", note: "", website: "" });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ billNo: string; net: number; delivery: number; phone: string; what: string; upi: string | null; upiLink: string | null; qr: string | null } | null>(null);

  useEffect(() => {
    setLines(readCart());
    return onCartChange(() => setLines(readCart()));
  }, []);
  useEffect(() => {
    fetch(`${ERP_URL}/api/public/fabrics`)
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) return setFabs(new Map());
        setFabs(new Map([...(j.fabrics ?? []), ...(j.pieces ?? []).map((f: Fab) => ({ ...f, unit: "piece" as const }))].map((f: Fab) => [f.code, f])));
        if (j.delivery) setDelivery(j.delivery);
        if (j.lengths) setLengths(j.lengths);
      })
      .catch(() => setFabs(new Map()));
  }, []);

  const rows = useMemo(() => lines.map((l) => ({ l, f: fabs?.get(l.code) ?? null })), [lines, fabs]);
  const ok = rows.filter((r) => r.f && (r.f.available ?? 0) > 0);
  const subtotal = Math.round(ok.reduce((s, r) => s + Math.min(r.l.qty, r.f!.available!) * r.f!.rate, 0) * 100) / 100;
  const pinOk = /^\d{6}$/.test(form.pincode.trim());
  const d = deliveryFor(form.pincode, subtotal, delivery);
  const total = subtotal + (pinOk ? d.charge : 0);

  const setQty = (code: string, qty: number) => writeCart(lines.map((l) => (l.code === code ? { ...l, qty } : l)));
  const remove = (code: string) => writeCart(lines.filter((l) => l.code !== code));

  const place = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!ok.length) return setError("Your cart is empty.");
    setSending(true);
    try {
      const r = await fetch(`${ERP_URL}/api/public/fabric-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, phone: form.phone.replace(/\s/g, ""), items: ok.map((x) => ({ code: x.l.code, qty: Math.min(x.l.qty, x.f!.available!) })) }),
      });
      const j = await r.json();
      if (j.ok) {
        setDone({ what: ok.map((x) => `${x.l.code} ${amount(x.f!, Math.min(x.l.qty, x.f!.available!))}`).join(", "), billNo: j.billNo, net: j.net, delivery: j.delivery, phone: form.phone.replace(/\s/g, ""), upi: j.upi ?? null, upiLink: j.upiLink ?? null, qr: j.qr ?? null });
        writeCart([]);
      } else if (j.error === "stock") {
        const item = ok[j.item];
        setError(`Only ${j.left} ${item?.f?.unit === "piece" ? "piece(s)" : "m"} of ${item?.l.code} left now — please change the quantity.`);
      } else setError(ERRORS[j.error] ?? ERRORS.server);
    } catch {
      setError(ERRORS.server);
    } finally {
      setSending(false);
    }
  };

  if (done) return <PayNow done={done} />;

  if (!lines.length)
    return (
      <div className="cart-empty">
        <p>Your cart is empty. <span lang="ml">കാർട്ട് ഒഴിഞ്ഞിരിക്കുന്നു.</span></p>
        <a className="btn gold" href="/tailoring-fabrics/">
          See today&apos;s fabrics
        </a>
      </div>
    );

  return (
    <div className="cart">
      <ul className="cart-lines" aria-busy={!fabs}>
        {rows.map(({ l, f }) => {
          const piece = f?.unit === "piece";
          const gone = fabs && (!f || !(f.available! > 0));
          return (
            <li key={l.code} className={gone ? "gone" : undefined} data-testid={`cart-${l.code}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {f?.thumb ? <img src={f.thumb} alt="" /> : <span className="cart-img" />}
              <div className="cart-info">
                <span className="fab-code">{l.code}</span>
                <b>{f?.name ?? (fabs ? "No longer available" : "…")}</b>
                {f && !gone && (
                  <span className="muted small">
                    {inr(f.rate)} {piece ? (f.pieceMtr ? `for a ${f.pieceMtr} m piece` : "a piece") : "a metre"}
                  </span>
                )}
                {f && !gone && !piece && <span className="muted small">{lengthNote(f, lengths, Math.min(l.qty, f.available!))}</span>}
                {gone && <span className="cart-gone">Sold out — please remove</span>}
              </div>
              {f && !gone && (
                <span className="cart-qty">
                  <LengthInput value={Math.min(l.qty, f.available!)} max={f.available!} piece={piece} label={`${piece ? "Pieces" : "Metres"} of ${l.code}`} onChange={(q) => setQty(l.code, q)} />
                </span>
              )}
              <span className="cart-amt">{f && !gone ? inr(Math.round(Math.min(l.qty, f.available!) * f.rate * 100) / 100) : ""}</span>
              <button type="button" className="cart-x" onClick={() => remove(l.code)} aria-label={`Remove ${l.code}`}>
                ×
              </button>
            </li>
          );
        })}
      </ul>

      <form className="cart-form" onSubmit={place}>
        <div className="cart-sum">
          <div>
            <span>Fabrics</span>
            <b>{inr(subtotal)}</b>
          </div>
          <div>
            <span>Delivery {pinOk ? (d.kerala ? "(Kerala)" : "(outside Kerala)") : ""}</span>
            <b>{pinOk ? (d.charge ? inr(d.charge) : "Free") : "Enter your PIN code"}</b>
          </div>
          {pinOk && (
            <p className="muted small" data-testid="reaches">
              Pay today and it should reach you by <b>{reachesBy(d.kerala)}</b>.
            </p>
          )}
          {pinOk && d.charge > 0 && d.free > 0 && (
            <p className="muted small">
              Free delivery {d.kerala ? "in Kerala" : "outside Kerala"} on orders of {inr(d.free)} or more — add {inr(Math.max(0, d.free - subtotal))} more.
            </p>
          )}
          <div className="cart-total">
            <span>Total</span>
            <b data-testid="cart-total">{inr(total)}</b>
          </div>
        </div>

        <div className="cart-fields">
          <label>
            Name
            <input required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" />
          </label>
          <label>
            WhatsApp number
            <input required inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="10-digit mobile" autoComplete="tel" />
          </label>
          <label className="wide">
            Delivery address (house, street, place, district)
            <textarea required minLength={10} rows={3} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} autoComplete="street-address" />
          </label>
          <label>
            PIN code
            <input required inputMode="numeric" pattern="\d{6}" maxLength={6} value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, "") })} autoComplete="postal-code" />
          </label>
          <label>
            Note (optional)
            <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={300} />
          </label>
          {/* honeypot: people never see or fill this */}
          <input className="hp" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} aria-hidden="true" />
        </div>
        {error && (
          <p className="cart-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn gold" disabled={sending || !ok.length} data-testid="place-order">
          {sending ? "Placing the order…" : `Place order · ${inr(total)}`}
        </button>
        <p className="muted small">No payment now: we confirm on WhatsApp and send the UPI details. Stock is kept for you once you place the order.</p>
        <p className="muted small">
          By ordering you accept our <a href="/returns/">returns policy</a> and <a href="/terms/">terms</a>.
        </p>
      </form>
    </div>
  );
}

/**
 * Straight after the order: pay now by UPI — a button that opens the UPI app (phones), the QR code to scan (computers,
 * or a screenshot), and the UPI ID. Then "I have paid" tells the shop to check; it is marked paid only by the shop.
 */
function PayNow({ done }: { done: { billNo: string; net: number; delivery: number; phone: string; what: string; upi: string | null; upiLink: string | null; qr: string | null } }) {
  const [ref, setRef] = useState("");
  const [told, setTold] = useState<"no" | "sending" | "yes" | "error">("no");
  const [copied, setCopied] = useState(false);
  // the form was further down the page: bring the pay panel to the top of the screen
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // after the page has laid out the panel (the long form above it is gone)
    const id = requestAnimationFrame(() => {
      const el = top.current;
      if (el) window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - 90) });
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const total = (
    <>
      Total <b>{inr(done.net)}</b>
      {done.delivery ? ` (with ${inr(done.delivery)} delivery)` : " (free delivery)"}
    </>
  );
  const tell = async () => {
    setTold("sending");
    try {
      const r = await fetch(`${ERP_URL}/api/public/fabric-order/paid`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billNo: done.billNo, phone: done.phone, ref: ref.replace(/\W/g, "") || undefined }),
      });
      setTold((await r.json()).ok ? "yes" : "error");
    } catch {
      setTold("error");
    }
  };
  if (!done.upi)
    return (
      <div className="cart-done" data-testid="cart-done" ref={top}>
        <h2>Thank you — order {done.billNo} placed.</h2>
        <p>
          {total}. We will confirm on WhatsApp and send the UPI details; we pack and send it as soon as the payment comes.{" "}
          <span lang="ml">WhatsApp-ൽ ഞങ്ങൾ ബന്ധപ്പെടും.</span>
        </p>
        <a className="btn gold" href={waLink(`SUXUS | Heritage Tailor — I placed order ${done.billNo} on the website: ${done.what} (${inr(done.net)}).`)} target="_blank" rel="noopener">
          Message us on WhatsApp
        </a>
      </div>
    );
  return (
    <div className="cart-done pay" data-testid="cart-done" ref={top}>
      <h2>Order {done.billNo} placed — pay now to confirm it.</h2>
      <p>
        {total}. Pay by UPI now and we pack it today. <span lang="ml">ഇപ്പോൾ UPI-ൽ പണം അടയ്ക്കൂ.</span>
      </p>
      <div className="pay-grid">
        <div className="pay-how">
          {done.upiLink && (
            <a className="btn gold pay-app" href={done.upiLink} data-testid="pay-upi">
              Pay {inr(done.net)} in a UPI app
            </a>
          )}
          <p className="muted small">GPay, PhonePe, Paytm, BHIM… If the button does not open an app, scan the QR code or pay to this UPI ID:</p>
          <div className="pay-id">
            <code data-testid="pay-id">{done.upi}</code>
            <button
              type="button"
              className="btn small ghost"
              onClick={() => {
                void navigator.clipboard?.writeText(done.upi!).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied ✓" : "Copy"}
            </button>
          </div>
          <p className="muted small">
            Amount <b>{inr(done.net)}</b> · note <b>{done.billNo}</b>
          </p>
        </div>
        {done.qr && (
          <figure className="pay-qr" data-testid="pay-qr">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`data:image/svg+xml;utf8,${encodeURIComponent(done.qr)}`} alt={`UPI QR code to pay ${inr(done.net)}`} width={220} height={220} />
            <figcaption>Scan with any UPI app</figcaption>
          </figure>
        )}
      </div>
      {told === "yes" ? (
        <p className="pay-told" data-testid="pay-told">
          Thank you! We will check the payment and send your order. <span lang="ml">പണം കിട്ടിയോ എന്ന് നോക്കി ഞങ്ങൾ അയച്ചുതരും.</span>
        </p>
      ) : (
        <div className="pay-paid">
          <label>
            After paying: UPI reference no. (optional)
            <input value={ref} onChange={(e) => setRef(e.target.value)} inputMode="numeric" maxLength={24} placeholder="e.g. last 4 digits" aria-label="UPI reference" />
          </label>
          <button type="button" className="btn" onClick={() => void tell()} disabled={told === "sending"} data-testid="pay-done">
            {told === "sending" ? "Sending…" : "I have paid"}
          </button>
          {told === "error" && <p className="cart-error">Could not send — please WhatsApp us the payment screenshot.</p>}
        </div>
      )}
      <a className="atc-go" href={waLink(`SUXUS | Heritage Tailor — order ${done.billNo}: ${done.what} (${inr(done.net)}).`)} target="_blank" rel="noopener">
        Questions? WhatsApp us →
      </a>
    </div>
  );
}
