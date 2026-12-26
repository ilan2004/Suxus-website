import Link from "next/link";
import { stockLevel } from "@/lib/stock-level";
import { asc } from "drizzle-orm";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { fabricsWithStock, qualityTexts, withoutFabricCosts } from "@/lib/queries";
import { PageHeader } from "@/components/app/page-header";
import { isPiece } from "@/lib/units";
import { StatCard } from "@/components/app/stat-card";
import { FabricsView } from "./fabrics-view";
import { rupees, num } from "@/lib/utils";
import { storageMode } from "@/lib/storage";
import { AlertTriangle, Layers, Ruler, Wallet } from "lucide-react";

export const metadata = { title: "Fabric Stock" };

export default async function FabricsPage() {
  const session = await requireUser();
  const db = await getDb();
  const [fabrics, settings, suppliers, texts] = await Promise.all([
    fabricsWithStock().then((r) => (can(session.role, "costs") ? r : withoutFabricCosts(r))),
    getSettings(),
    db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(asc(schema.suppliers.name)),
    qualityTexts(),
  ]);
  const active = fabrics.filter((f) => f.active);
  // low stock: the same figure for both units (metres or pieces left)
  // red: nothing left; yellow: uniform cloth below the Settings level (display fabrics are kept small on purpose)
  const out = active.filter((f) => stockLevel(f, settings.shop.lowStockMtr) === "out");
  const low = active.filter((f) => stockLevel(f, settings.shop.lowStockMtr) === "low");
  return (
    <>
      <PageHeader
        title="Fabric Stock"
        ml="തുണി സ്റ്റോക്ക് (മീറ്റർ)"
        description="Sold and balance metres update automatically from every bill."
        actions={
          can(session.role, "money") ? (
            <Link href="/fabrics/price-list" className="inline-flex h-9 items-center rounded-md border bg-card px-3 text-sm font-medium hover:bg-accent">
              Family price list <span className="ml ml-1">കുടുംബ വില</span> →
            </Link>
          ) : undefined
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Fabrics" ml="ഇനങ്ങൾ" value={active.length} icon={Layers} />
        <StatCard
          label="Balance metres"
          ml="ബാക്കി മീറ്റർ"
          value={num(active.filter((f) => !isPiece(f.unit)).reduce((s, f) => s + f.balanceMtr, 0))}
          // pieces are counted on their own, never added to metres
          sub={active.some((f) => isPiece(f.unit)) ? `+ ${num(active.filter((f) => isPiece(f.unit)).reduce((s, f) => s + f.balanceMtr, 0))} pcs` : undefined}
          icon={Ruler}
        />
        {can(session.role, "costs") && (
          <StatCard label="Stock value (cost)" ml="സ്റ്റോക്ക് മൂല്യം" value={rupees(active.reduce((s, f) => s + f.stockValue, 0))} icon={Wallet} tone="gold" />
        )}
        <StatCard
          label="No stock"
          ml="തീർന്നത്"
          value={out.length}
          sub={low.length ? `+ ${low.length} uniform cloth under ${settings.shop.lowStockMtr} m` : `Uniform cloth under ${settings.shop.lowStockMtr} m: none`}
          icon={AlertTriangle}
          tone={out.length ? "destructive" : low.length ? "warning" : "success"}
        />
      </div>
      <FabricsView
        rows={fabrics}
        texts={texts}
        suppliers={suppliers}
        lists={{ fabricType: settings.lists.fabricType, colourFamily: settings.lists.colourFamily, partner: settings.lists.partner, mrpPct: settings.shop.mrpMarkupPct ?? 20 }}
        compositions={settings.compositions}
        lowStock={settings.shop.lowStockMtr}
        showCost={can(session.role, "costs")}
        stockEnabled={(await features()).stock}
        photosEnabled={storageMode() !== "off"}
      />
    </>
  );
}
