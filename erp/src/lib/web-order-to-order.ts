import "server-only";
import { listPriceFor, type PriceRow } from "./stitching-prices";
import { sleeveOfVariant, variantsFor, type VariantLists } from "./variants";
import type { WebOrderFull } from "./web-orders";
import type { OrderInitial } from "@/components/forms/order-form";

/**
 * A confirmed website order → what the normal stitching order form starts with: the customer, one item per garment
 * (qty as ordered) with its variant (sleeve / pant model), the stitching price from the price list, the shop fabric
 * by its code, and a short remark naming the website order. The measurements, pocket and pant style are already on
 * the customer's measurement records (saved from the website order), which the job slip prints as usual.
 */
export function orderInitialFromWebOrder(o: WebOrderFull, opts: { variants: VariantLists | null; prices: PriceRow[] | null }): OrderInitial {
  const items = o.items.map((it) => {
    const item = it.garment === "Shirt" ? "Shirt" : "Pant";
    const choices = opts.variants ? variantsFor(item, opts.variants) : [];
    const variant =
      it.garment === "Shirt"
        ? (choices.find((v) => sleeveOfVariant(v) === it.sleeve) ?? null)
        : (choices.find((v) => (it.model === "Loose" ? /loose/i.test(v) : !/loose/i.test(v))) ?? null);
    const listRate = opts.prices ? listPriceFor(opts.prices, item, variant) : null;
    return { item, qty: it.qty, rate: listRate ?? 0, listRate, variant, fabricId: o.fabrics[it.fabricCode]?.id ?? null, wearerId: null, tailorId: null };
  });
  // the customer's note only: it prints on the job slip, where the measurement remarks already name the website order
  // (the link itself is kept on both records; courier address and country stay on the website order)
  const remarks = o.note?.trim() || undefined;
  return {
    customerId: o.customerId ?? undefined,
    workType: "Shop Fabric Stitching",
    remarks,
    items,
  };
}
