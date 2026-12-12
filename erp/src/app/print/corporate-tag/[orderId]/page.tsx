import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { corporateOrder } from "@/lib/corporate-queries";
import { AutoPrint } from "@/components/print/auto-print";
import { Barcode } from "@/app/print/labels/barcode";

export const metadata = { title: "Staff tag" };

const nameSize = (s: string) => (s.length <= 9 ? 20 : s.length <= 13 ? 16 : s.length <= 18 ? 13 : s.length <= 26 ? 11 : 9);

/*
 * Corporate staff tag on the TSC TE244, 60 × 40 mm — the same page rules as the bundle label. Twenty shirts of the
 * same fabric look alike after cutting: the tag says whose it is (staff name), the order, the item and the tag
 * number, with the tag number as a CODE128 barcode.
 */
const CSS = `
.labels { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; padding: 24px 0; }
.blabel {
  width: 60mm; height: 39.5mm; box-sizing: border-box; padding: 1.8mm 2.2mm 1.4mm; overflow: hidden;
  display: flex; flex-direction: column; background: #fff; color: #000; line-height: 1.1;
  box-shadow: 0 1px 3px rgba(0,0,0,.2); font-family: Arial, Helvetica, sans-serif;
}
.blabel .top { display: flex; justify-content: space-between; align-items: baseline; gap: 2mm; }
.blabel .ord { font-size: 13pt; font-weight: 900; letter-spacing: .02em; }
.blabel .co { font-size: 7.5pt; font-weight: 800; text-align: right; overflow: hidden; white-space: nowrap; text-overflow: clip; max-width: 30mm; }
.blabel .who { font-weight: 900; text-transform: uppercase; margin-top: .6mm; overflow-wrap: anywhere;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.blabel .what { font-size: 9.5pt; font-weight: 800; margin-top: .3mm; white-space: nowrap; overflow: hidden; }
.blabel .code { margin-top: auto; }
.blabel svg { display: block; height: 8.5mm; width: 100%; }
.blabel .num { font-size: 7pt; font-weight: 800; text-align: center; margin-top: .3mm; }
@media print {
  @page { size: 60mm 40mm; margin: 0; }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  .print-shell { min-height: 0 !important; background: #fff !important; }
  .labels { display: block; padding: 0; }
  .blabel { box-shadow: none; break-after: page; page-break-after: always; break-inside: avoid; }
  .blabel:last-child { break-after: auto; page-break-after: auto; }
}
`;

export default async function CorporateTag({ params, searchParams }: { params: Promise<{ orderId: string }>; searchParams: Promise<{ staff?: string }> }) {
  await requireUser();
  const d = await corporateOrder(Number((await params).orderId));
  if (!d) notFound();
  const only = Number((await searchParams).staff);
  const rows = only ? d.staff.filter((s) => s.id === only) : d.staff;
  if (!rows.length) notFound();
  return (
    <>
      <style>{CSS}</style>
      <AutoPrint auto={false} paper="label" />
      <div className="labels">
        {rows.map((s) => (
          <div className="blabel" key={s.id}>
            <div className="top">
              <span className="ord">{d.order.orderNo}</span>
              <span className="co">{d.order.companyName}</span>
            </div>
            <div className="who" style={{ fontSize: `${nameSize(s.staffName)}pt` }}>
              {s.staffName}
            </div>
            <div className="what">
              {s.item}
              {s.qty > 1 ? ` × ${s.qty}` : ""}
              {s.designation ? ` · ${s.designation}` : ""}
            </div>
            <div className="code">
              <Barcode value={s.tagNo} />
              <div className="num">{s.tagNo}</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
