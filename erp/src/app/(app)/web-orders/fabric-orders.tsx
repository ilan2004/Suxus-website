"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, MessageCircle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cancelSale, markWebOrderPaid } from "@/lib/actions/sales";
import { cn, rupees } from "@/lib/utils";
import { SAYS_PAID } from "@/lib/web-shop";

export type FabricOrder = {
  id: number;
  billNo: string;
  date: string;
  name: string | null;
  phone: string | null;
  net: number;
  paymentMode: string;
  partner: string | null;
  cancelled: boolean;
  remarks: string | null;
  items: { description: string; metres: number; rate: number; piece: boolean; delivery: boolean }[];
};

const waNumber = (p: string | null) => (p ?? "").replace(/\D/g, "");

/** The confirm message: what they ordered, the total, and how to pay (UPI link when the UPI ID is set). */
function confirmText(o: FabricOrder, shopName: string, upiId: string) {
  const lines = o.items.map((i) => (i.delivery ? `${i.description}: ₹${i.rate}` : `• ${i.description} — ${i.piece ? `${i.metres} pc` : `${i.metres} m`} × ₹${i.rate}`));
  const upi = upiId ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(shopName)}&am=${o.net.toFixed(2)}&cu=INR&tn=${encodeURIComponent(o.billNo)}` : "";
  return [
    `${shopName} — thank you for your order ${o.billNo}.`,
    ...lines,
    `Total: ₹${o.net}`,
    upiId ? `Please pay by UPI to ${upiId}${upi ? `\n${upi}` : ""}` : "We will send the payment details shortly.",
    "We pack and send it as soon as the payment is received.",
  ].join("\n");
}

export function FabricOrders({ orders, shopName, upiId, upiOwner }: { orders: FabricOrder[]; shopName: string; upiId: string; upiOwner: string }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const paid = (o: FabricOrder) => !o.cancelled && o.paymentMode !== "Credit (Due)";
  const waiting = orders.filter((o) => !o.cancelled && !paid(o)).length;
  /** the customer tapped "I have paid" on the website — check the UPI app, then Paid */
  const says = (o: FabricOrder) => !o.cancelled && !paid(o) && (o.remarks ?? "").includes(SAYS_PAID);

  const markPaid = (o: FabricOrder) =>
    start(async () => {
      if (!window.confirm(`${o.billNo}: ₹${o.net} received by UPI${upiOwner && upiOwner !== "Business Account" ? ` (into ${upiOwner}'s account)` : ""}?`)) return;
      const r = await markWebOrderPaid(o.id);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${o.billNo} marked paid — pack and send`);
      router.refresh();
    });
  const cancel = (o: FabricOrder) =>
    start(async () => {
      const reason = window.prompt(`Cancel ${o.billNo}? Its stock comes back. Reason:`, "Customer did not pay");
      if (!reason) return;
      const r = await cancelSale(o.id, `Website order: ${reason}`);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${o.billNo} cancelled — stock is back`);
      router.refresh();
    });

  return (
    <section className="mb-6" data-testid="fabric-orders">
      <h2 className="mb-2 font-display text-lg font-semibold">
        Fabric orders <span className="ml text-sm">തുണി ഓർഡർ</span>
        <span className="ml-2 text-sm font-normal text-muted-foreground">{waiting} waiting for payment</span>
      </h2>
      {orders.length === 0 ? (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">No fabric orders from the website yet.</p>
      ) : (
        <div className="grid gap-2">
          {orders.map((o) => (
            <div key={o.id} className={cn("grid gap-2 rounded-xl border bg-card p-3", o.cancelled && "opacity-60")} data-testid={`fabric-order-${o.billNo}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link href={`/sales/${o.id}`} className="font-mono text-sm underline">
                  {o.billNo}
                </Link>
                <b>{o.name}</b>
                <span className="tabular-nums text-sm text-muted-foreground">{o.phone}</span>
                <span className="ml-auto font-semibold tabular-nums">{rupees(o.net)}</span>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-xs font-medium",
                    o.cancelled ? "bg-muted text-muted-foreground" : paid(o) ? "bg-success/15 text-success" : says(o) ? "bg-primary/15 text-primary" : "bg-warning/15 text-warning",
                  )}
                  data-testid={`status-${o.billNo}`}
                >
                  {o.cancelled
                    ? "Cancelled"
                    : paid(o)
                      ? `Paid${o.partner ? ` · ${o.partner}` : ""}`
                      : says(o)
                        ? `Customer says paid${(o.remarks ?? "").match(/UPI ref (\w+)/)?.[1] ? ` · ref ${(o.remarks ?? "").match(/UPI ref (\w+)/)![1]}` : ""} — check your UPI app`
                        : "Waiting for payment"}
                </span>
              </div>
              <ul className="text-sm">
                {o.items.map((i, k) => (
                  <li key={k} className={cn(i.delivery && "text-muted-foreground")}>
                    {i.delivery ? `${i.description}: ${rupees(i.rate)}` : `${i.description} — ${i.piece ? `${i.metres} pc` : `${i.metres} m`} × ${rupees(i.rate)}`}
                  </li>
                ))}
              </ul>
              {o.remarks && <p className="text-xs text-muted-foreground">{o.remarks.replace(/^Website order · /, "")}</p>}
              {!o.cancelled && (
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <a href={`https://wa.me/${waNumber(o.phone)}?text=${encodeURIComponent(confirmText(o, shopName, upiId))}`} target="_blank" rel="noreferrer">
                      <MessageCircle /> WhatsApp: confirm & pay link
                    </a>
                  </Button>
                  {!paid(o) && (
                    <>
                      <Button size="sm" variant="gold" onClick={() => markPaid(o)} disabled={busy}>
                        <CheckCircle2 /> Paid
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => cancel(o)} disabled={busy}>
                        <X /> Cancel (stock back)
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {!upiId && <p className="mt-2 text-xs text-warning">Set the UPI ID in Settings → Shop & bills so the WhatsApp message carries a pay link.</p>}
    </section>
  );
}
