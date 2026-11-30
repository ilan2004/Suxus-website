"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Scissors, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { saveWebOrderToCustomer, setWebOrderStatus, startStitchingOrder } from "@/lib/actions/web-orders";
import { cn } from "@/lib/utils";

/** Save to the customer + measurements, and the status (new / confirmed / cancelled). */
export function WebOrderActions({
  id,
  status,
  customer,
  handled,
  stitchingOrder,
  linkReady = false,
}: {
  id: number;
  status: string;
  customer: { id: number; code: string; name: string } | null;
  handled: string | null;
  /** the stitching order made from this website order (one at most) */
  stitchingOrder?: { id: number; orderNo: string; status: string } | null;
  /** the database has the website order ↔ stitching order link (0037) */
  linkReady?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  return (
    <div className="grid gap-3 border-t pt-3">
      {customer ? (
        <p data-testid="saved-customer">
          Saved to{" "}
          <Link href={`/customers/${customer.id}`} className="font-medium underline">
            {customer.code} · {customer.name}
          </Link>{" "}
          with the measurements.{!linkReady && " Make the stitching order from the customer as usual."}
        </p>
      ) : (
        <Button
          type="button"
          disabled={pending}
          data-testid="save-customer"
          onClick={() =>
            start(async () => {
              const r = await saveWebOrderToCustomer(id);
              if (!r.ok) return void toast.error(r.error);
              toast.success(`Saved — ${r.data.measurements} measurement record${r.data.measurements === 1 ? "" : "s"}`);
              router.refresh();
            })
          }
        >
          {pending ? <Loader2 className="animate-spin" /> : <UserPlus />} Save to customer & measurements
        </Button>
      )}
      {linkReady &&
        (stitchingOrder ? (
          <p className="rounded-md border border-success/40 bg-success/10 p-2" data-testid="linked-order">
            Stitching order{" "}
            <Link href={`/orders/${stitchingOrder.id}`} className="font-semibold underline">
              {stitchingOrder.orderNo}
            </Link>{" "}
            · {stitchingOrder.status} <span className="ml text-muted-foreground">തയ്യൽ ഓർഡർ ഉണ്ടാക്കി</span>
          </p>
        ) : status === "confirmed" ? (
          <div className="grid gap-1">
            <Button
              type="button"
              disabled={pending}
              data-testid="create-stitching-order"
              onClick={() =>
                start(async () => {
                  const r = await startStitchingOrder(id);
                  if (!r.ok) return void toast.error(r.error);
                  // a full page load: the customer may have just been saved, and this page is being refreshed
                  window.location.assign(r.data.href);
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : <Scissors />} Create stitching order
            </Button>
            <p className="text-xs text-muted-foreground">Opens the order form filled from this website order — check and save. ഓർഡർ ഫോം നിറച്ച് തുറക്കും.</p>
          </div>
        ) : status === "new" ? (
          <p className="text-xs text-muted-foreground" data-testid="confirm-first">Confirm the order (call / WhatsApp) to make the stitching order.</p>
        ) : null)}
      <div className="grid grid-cols-3 gap-1 rounded-md border bg-muted p-0.5" role="radiogroup" aria-label="Status">
        {(["new", "confirmed", "cancelled"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={status === s}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await setWebOrderStatus(id, s);
                if (!r.ok) return void toast.error(r.error);
                router.refresh();
              })
            }
            className={cn("h-9 rounded text-sm capitalize", status === s ? "bg-card font-semibold shadow-sm" : "text-muted-foreground")}
            data-testid={`status-${s}`}
          >
            {s}
          </button>
        ))}
      </div>
      {handled && <p className="text-xs text-muted-foreground">Last changed by {handled}</p>}
    </div>
  );
}
