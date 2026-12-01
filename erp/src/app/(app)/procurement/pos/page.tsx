import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { PageHeader } from "@/components/app/page-header";
import { poList, purchaseHistory } from "@/lib/procurement";
import { fmtDate, rupees } from "@/lib/utils";
import { ProcurementNav } from "../ui";

export const metadata = { title: "Purchase orders" };

/** Purchase orders to suppliers and the purchase history (every line), by supplier or fabric code. */
export default async function PosPage({ searchParams }: { searchParams: Promise<{ supplierId?: string; supplier?: string; code?: string; status?: string }> }) {
  const session = await requireUser();
  if (!(await features()).procurement) notFound();
  const sp = await searchParams;
  const prices = can(session.role, "prices");
  const supplierId = Number(sp.supplierId) || undefined;
  const suppliers = await (await getDb()).select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(schema.suppliers.name);
  const [pos, history] = await Promise.all([poList({ supplierId, status: sp.status }), purchaseHistory({ supplierId, code: sp.code?.trim() || undefined })]);
  return (
    <>
      <PageHeader title="Purchase orders & history" ml="പർച്ചേസ് ഓർഡർ / ചരിത്രം" description="Fabric ordered from suppliers for customer orders (not shop stock)." />
      <div className="grid gap-3">
        <ProcurementNav active="pos" />
        <form className="flex flex-wrap gap-2 text-sm" action="/procurement/pos">
          <select name="supplierId" defaultValue={sp.supplierId ?? ""} className="h-9 rounded-md border bg-card px-2" data-testid="po-supplier-filter"><option value="">All suppliers</option>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          <input name="code" defaultValue={sp.code ?? ""} placeholder="Fabric code" className="h-9 rounded-md border bg-card px-3" />
          <select name="status" defaultValue={sp.status ?? ""} className="h-9 rounded-md border bg-card px-2">
            <option value="">All</option>
            <option value="placed">Placed (waiting)</option>
            <option value="received">Received</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <button className="h-9 rounded-md border bg-card px-4">Show</button>
        </form>
        <section className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm" data-testid="po-list">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">PO</th><th className="p-2">Supplier</th><th className="p-2">Ordered</th><th className="p-2">Expected</th><th className="p-2">Status</th><th className="p-2">Lines</th>{prices && <th className="p-2 text-right">Total</th>}</tr></thead>
            <tbody>
              {pos.length === 0 && <tr><td className="p-3 text-muted-foreground" colSpan={7}>No purchase orders.</td></tr>}
              {pos.map((p) => (
                <tr key={p.id} className="border-t">
                  <td className="p-2"><Link href={`/procurement/pos/${p.id}`} className="font-medium underline">{p.poNo}</Link></td>
                  <td className="p-2">{p.supplierName}</td>
                  <td className="p-2">{fmtDate(p.orderDate)}</td>
                  <td className="p-2">{p.status === "received" ? `received ${fmtDate(p.receivedDate)}` : fmtDate(p.expectedDate)}</td>
                  <td className="p-2">{p.status}</td>
                  <td className="p-2">{p.lines}</td>
                  {prices && <td className="p-2 text-right">{rupees(p.total)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="grid gap-2 rounded-xl border bg-card p-3 text-sm">
          <h2 className="font-semibold">Purchase history — every fabric line <span className="ml">വാങ്ങിയതിന്റെ ചരിത്രം</span></h2>
          <table className="w-full" data-testid="history">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Date</th><th>Code</th><th>Brand · catalogue · quality</th><th>Supplier</th><th>Metres</th>{prices && <th>Rate</th>}<th>PO</th><th>Status</th></tr></thead>
            <tbody>
              {history.map((h, i) => (
                <tr key={i} className="border-t">
                  <td className="py-1">{fmtDate(h.orderDate)}</td><td><b>{h.fabricCode}</b></td><td className="text-xs" data-testid="hist-identity">{[h.brandName, h.catalogueName, h.quality].filter(Boolean).join(" · ") || "—"}</td><td>{h.supplierName}</td><td>{h.metres} m</td>{prices && <td>{rupees(h.rate)}</td>}
                  <td><Link href={`/procurement/pos/${h.poId}`} className="underline">{h.poNo}</Link></td><td>{h.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
