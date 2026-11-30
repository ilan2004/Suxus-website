import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { features } from "@/lib/db/features";
import { PageHeader } from "@/components/app/page-header";
import { OrderForm } from "@/components/forms/order-form";
import { webOrder } from "@/lib/web-orders";
import { orderInitialFromWebOrder } from "@/lib/web-order-to-order";
import { loadOrderFormData } from "../order-data";

export const metadata = { title: "New stitching order" };

export default async function NewOrderPage({ searchParams }: { searchParams: Promise<{ sale?: string; customer?: string; web?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const data = await loadOrderFormData(sp.sale ? Number(sp.sale) : null);

  // "Create stitching order" from a confirmed website order
  if (sp.web) {
    const o = (await features()).webOrderLink ? await webOrder(Number(sp.web)) : null;
    const problem = !o
      ? "Website order not found (or the database is not updated yet)."
      : o.stitchingOrder
        ? `Stitching order ${o.stitchingOrder.orderNo} is already made from website order #${o.id}.`
        : o.status !== "confirmed"
          ? `Website order #${o.id} is not confirmed yet — confirm it first.`
          : !o.customerId
            ? `Website order #${o.id} is not saved to a customer yet — use "Create stitching order" on the website order.`
            : null;
    return (
      <>
        <PageHeader title="New stitching order" ml="പുതിയ തയ്യൽ ഓർഡർ — വെബ്സൈറ്റ് ഓർഡറിൽ നിന്ന്" />
        {problem || !o ? (
          <div className="grid gap-3 rounded-xl border bg-card p-5 text-sm" data-testid="web-order-problem">
            <p>{problem}</p>
            <p className="flex gap-3">
              {o?.stitchingOrder && (
                <Link href={`/orders/${o.stitchingOrder.id}`} className="font-medium underline">
                  Open {o.stitchingOrder.orderNo}
                </Link>
              )}
              {o && (
                <Link href={`/web-orders/${o.id}`} className="underline">
                  Back to website order #{o.id}
                </Link>
              )}
            </p>
          </div>
        ) : (
          <OrderForm {...data} initial={orderInitialFromWebOrder(o, { variants: data.variants, prices: data.prices })} webOrder={{ id: o.id, customerName: o.name }} />
        )}
      </>
    );
  }

  return (
    <>
      <PageHeader title="New stitching order" ml="പുതിയ തയ്യൽ / ആൾട്ടറേഷൻ ഓർഡർ" />
      <OrderForm {...data} initial={sp.customer ? { customerId: Number(sp.customer) } : undefined} />
    </>
  );
}
