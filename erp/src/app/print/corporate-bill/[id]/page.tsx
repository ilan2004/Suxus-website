import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { corporateOrder } from "@/lib/corporate-queries";
import { getSetting } from "@/lib/settings";
import { AutoPrint } from "@/components/print/auto-print";
import { formatPhone } from "@/lib/phone";
import { fmtDate, num, today } from "@/lib/utils";
import { rupeesInWords } from "@/lib/words";

export const metadata = { title: "Company bill" };

/** A4 bill to the COMPANY for a corporate order: total pieces × one rate, to its billing address and GSTIN.
 *  The staff list is attached so the company can check who was supplied — with no amount per person. */
export default async function CorporateBill({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const d = await corporateOrder(Number((await params).id));
  if (!d) notFound();
  const o = d.order;
  const shop = await getSetting("shop");
  return (
    <>
      <AutoPrint auto={false} paper="A4" />
      <div className="py-6 print:py-0">
        <div className="mx-auto w-[210mm] min-h-[297mm] bg-white p-[14mm] text-[10.5pt] text-black shadow-lg print:min-h-0 print:w-auto print:p-0 print:shadow-none">
          <header className="flex items-start justify-between border-b-2 border-[#153D33] pb-4">
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/logo-topbar-light.svg" alt={shop.name} className="-ml-1 h-[17mm] w-auto" />
              <div className="mt-1 text-[9pt] tracking-[0.3em] text-[#8a6a2a]">{shop.tagline}</div>
              <div className="mt-1 text-[9pt]">{shop.services}</div>
            </div>
            <div className="text-right text-[9pt] leading-relaxed">
              <div>{shop.address1}</div>
              <div>{shop.address2}</div>
              <div>Ph: {shop.phone}</div>
              <div>{shop.email}</div>
              {shop.gstin && <div className="font-semibold">GSTIN: {shop.gstin}</div>}
            </div>
          </header>

          <h1 className="my-4 text-center text-[15pt] font-bold tracking-[0.3em]">INVOICE</h1>

          <div className="grid grid-cols-[1.4fr_1fr] gap-6 text-[10pt]">
            <div className="rounded border border-black/30 p-3">
              <div className="text-[8.5pt] text-black/60">Bill to</div>
              <div className="font-semibold">{o.companyName}</div>
              {o.contactPerson && <div>Attn: {o.contactPerson}</div>}
              {o.billingAddress && <div className="whitespace-pre-line">{o.billingAddress}</div>}
              {o.contactPhone && <div>Ph: {formatPhone(o.contactPhone)}</div>}
              {o.gstin && <div>GSTIN: {o.gstin}</div>}
            </div>
            <div className="grid content-start gap-1 rounded border border-black/30 p-3">
              <Kv k="Invoice No" v={o.orderNo} />
              <Kv k="Date" v={fmtDate(today())} />
              <Kv k="Order date" v={fmtDate(o.date)} />
              {o.clientBrand && <Kv k="For" v={o.clientBrand} />}
            </div>
          </div>

          <table className="mt-5 w-full border-collapse text-[10pt]">
            <thead>
              <tr className="bg-[#153D33] text-white">
                <th className="border border-black/30 px-2 py-1.5 text-left">#</th>
                <th className="border border-black/30 px-2 py-1.5 text-left">Description</th>
                <th className="border border-black/30 px-2 py-1.5 text-right">Pieces</th>
                <th className="border border-black/30 px-2 py-1.5 text-right">Rate</th>
                <th className="border border-black/30 px-2 py-1.5 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {(d.ratePieces > 0 || !d.orderBills.length) && (
                <tr>
                  <td className="border border-black/30 px-2 py-1.5">1</td>
                  <td className="border border-black/30 px-2 py-1.5">
                    {o.item}, stitched to individual measurements
                    {o.fabricCode ? ` — fabric ${o.fabricCode}` : ""}
                    <div className="text-[8.5pt] text-black/60">{d.staff.filter((r) => !r.order).length} staff · see the list below</div>
                  </td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">{d.ratePieces}</td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">{num(o.rate)}</td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">{num(d.rateTotal)}</td>
                </tr>
              )}
              {/* staff whose own stitching order (garments + fabric) the company pays */}
              {d.orderBills.map((b, i) => (
                <tr key={b.id}>
                  <td className="border border-black/30 px-2 py-1.5">{(d.ratePieces > 0 ? 2 : 1) + i}</td>
                  <td className="border border-black/30 px-2 py-1.5">
                    {b.items}
                    {b.fabric > 0 ? ", with fabric" : ""} — {b.staffName}
                    <div className="text-[8.5pt] text-black/60">
                      Order {b.orderNo} · {fmtDate(b.date)}
                      {b.paid > 0 ? ` · ₹${num(b.total)} less ₹${num(b.paid)} paid by him` : ""}
                    </div>
                  </td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums"></td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums"></td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">{num(b.due)}</td>
                </tr>
              ))}
              {d.logoPieces > 0 && (
                <tr>
                  <td className="border border-black/30 px-2 py-1.5">{(d.ratePieces > 0 || !d.orderBills.length ? 1 : 0) + d.orderBills.length + 1}</td>
                  <td className="border border-black/30 px-2 py-1.5">Embroidered logo{o.embroideryCode ? ` (${o.embroideryCode})` : ""}</td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">{d.logoPieces}</td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">{num(o.logoRate)}</td>
                  <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">{num(d.logoTotal)}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              {d.discount > 0 && (
                <>
                  <tr>
                    <td colSpan={4} className="border border-black/30 px-2 py-1.5 text-right">
                      Sub total
                    </td>
                    <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">₹{num(d.gross)}</td>
                  </tr>
                  <tr>
                    <td colSpan={4} className="border border-black/30 px-2 py-1.5 text-right">
                      Discount{o.discountType === "percent" ? ` (${o.discountValue}%)` : ""}
                    </td>
                    <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">− ₹{num(d.discount)}</td>
                  </tr>
                </>
              )}
              <tr className="font-semibold">
                <td colSpan={4} className="border border-black/30 px-2 py-1.5 text-right">
                  Total
                </td>
                <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">₹{num(d.total)}</td>
              </tr>
              {d.received > 0 && (
                <>
                  <tr>
                    <td colSpan={4} className="border border-black/30 px-2 py-1.5 text-right">
                      Received
                    </td>
                    <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">₹{num(d.received)}</td>
                  </tr>
                  <tr className="font-semibold">
                    <td colSpan={4} className="border border-black/30 px-2 py-1.5 text-right">
                      Balance due
                    </td>
                    <td className="border border-black/30 px-2 py-1.5 text-right tabular-nums">₹{num(d.balance)}</td>
                  </tr>
                </>
              )}
            </tfoot>
          </table>
          <p className="mt-2 text-[9.5pt]">
            <span className="text-black/60">Amount in words: </span>
            {rupeesInWords(d.total)}
          </p>

          <h2 className="mt-6 text-[10.5pt] font-bold">Staff supplied</h2>
          <table className="mt-2 w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                <th className="border border-black/30 px-2 py-1 text-left">#</th>
                <th className="border border-black/30 px-2 py-1 text-left">Name</th>
                <th className="border border-black/30 px-2 py-1 text-left">Designation / vehicle</th>
                <th className="border border-black/30 px-2 py-1 text-right">Qty</th>
                <th className="border border-black/30 px-2 py-1 text-left">Collected</th>
              </tr>
            </thead>
            <tbody>
              {d.staff.map((s) => (
                <tr key={s.id}>
                  <td className="border border-black/30 px-2 py-1">{s.slNo}</td>
                  <td className="border border-black/30 px-2 py-1">{s.staffName}</td>
                  <td className="border border-black/30 px-2 py-1">{s.designation ?? ""}</td>
                  <td className="border border-black/30 px-2 py-1 text-right">{s.qty}</td>
                  <td className="border border-black/30 px-2 py-1">{s.collectedOn ? fmtDate(s.collectedOn) : s.status === "Ready" ? "Ready" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-10 flex justify-between text-[9.5pt]">
            <div className="text-black/60">Thank you for your business.</div>
            <div className="text-center">
              <div className="h-12" />
              <div className="border-t border-black/50 px-6 pt-1">For {shop.name}</div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function Kv({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-black/60">{k}</span>
      <span className="font-medium">{v}</span>
    </div>
  );
}
