/**
 * The COMPLETE schema, for the migration tool only (drizzle.config.ts points here). It is the app schema plus the
 * columns the app reaches only through ./ext.ts. The app itself never imports this file.
 * Local declarations below take precedence over the `export *` names, so drizzle-kit sees the full tables.
 */
import { boolean, integer, jsonb, numeric, pgTable, text, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
import { measurementDraftsColumns, measurementDraftsIndexes, bulkOrderItemsColumns, fabricsColumns, fabricsIndexes, measurementsColumns, measurementsIndexes, orderItemsColumns, ordersColumns, ordersIndexes, staffColumns, suppliersColumns, wearers, webOrdersColumns, webOrdersIndexes } from "./schema";

export * from "./schema";

const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: "number" });

export const staff = pgTable("staff", {
  ...staffColumns(),
  /** Simple measurement mode (ലളിതമായ അളവ് രീതി) — migration 0021 */
  simpleMode: boolean("simple_mode").notNull().default(false),
});

export const suppliers = pgTable(
  "suppliers",
  {
    ...suppliersColumns(),
    /** Stable key of a master supplier used by procurement (SHREE-ERODE, AMCOR-MANJERI): procurement never matches suppliers by name — migration 0040 */
    code: text("code"),
  },
  (t) => [uniqueIndex("suppliers_code_idx").on(t.code)],
);

export const fabrics = pgTable(
  "fabrics",
  {
    ...fabricsColumns(),
    /** First entry snapshot, taken before the first Add / Adjust stock — migration 0019 */
    openingMtr: money("opening_mtr"),
    openingCostPerMtr: money("opening_cost_per_mtr"),
    /** Shirt + trouser combinations: shirting / suiting / both, and a colour-group override (null = automatic) — migration 0031 */
    suitableFor: text("suitable_for").notNull().default("both"),
    colourBucket: text("colour_bucket"),
  },
  fabricsIndexes,
);

export const orderItems = pgTable("order_items", {
  ...orderItemsColumns(),
  /** Whose garment — migration 0020 */
  wearerId: integer("wearer_id").references(() => wearers.id, { onDelete: "set null" }),
  /** Garment variant (തരം): Full sleeve / Half sleeve, Regular / Loose model … Null = not set (older items) — migration 0024 */
  variant: text("variant"),
  /** Stitching price list at the time the charge was filled (null = no list price) — migration 0025 */
  listRate: money("list_rate"),
  /** Who set a charge different from the list price — migration 0025 */
  rateChangedBy: text("rate_changed_by"),
});

export const bulkOrderItems = pgTable("bulk_order_items", {
  ...bulkOrderItemsColumns(),
  /** Variant (തരം) and the price-list snapshot, as on order items — migration 0025 */
  variant: text("variant"),
  listRate: money("list_rate"),
  rateChangedBy: text("rate_changed_by"),
});

export const measurements = pgTable(
  "measurements",
  {
    ...measurementsColumns(),
    /** Whose measurements — migration 0020 */
    wearerId: integer("wearer_id").references(() => wearers.id, { onDelete: "set null" }),
    /** Pocket choices on a shirt record (null = not recorded) — migration 0026 */
    pocket: jsonb("pocket"),
    /** Pant style on a pant record (null = not recorded) — migration 0035 */
    pantStyle: jsonb("pant_style"),
  },
  measurementsIndexes,
);

export const measurementDrafts = pgTable(
  "measurement_drafts",
  {
    ...measurementDraftsColumns(),
    /** Pocket choices of the entry in progress — migration 0026 */
    pocket: jsonb("pocket"),
    /** Pant style of the entry in progress — migration 0036 */
    pantStyle: jsonb("pant_style"),
  },
  measurementDraftsIndexes,
);

/** Stitching order made from a website order — migration 0037 (one order per website order) */
export const orders = pgTable(
  "orders",
  {
    ...ordersColumns(),
    webOrderId: integer("web_order_id").references((): AnyPgColumn => webOrders.id, { onDelete: "set null" }),
  },
  (t) => [...ordersIndexes(t), uniqueIndex("orders_web_order_idx").on(t.webOrderId)],
);

/** Website order: the country it came from, and the stitching order made from it — migration 0037 */
export const webOrders = pgTable(
  "web_orders",
  {
    ...webOrdersColumns(),
    countryIso: text("country_iso"),
    countryName: text("country_name"),
    countryDial: text("country_dial"),
    orderId: integer("order_id").references((): AnyPgColumn => orders.id, { onDelete: "set null" }),
  },
  (t) => [...webOrdersIndexes(t), uniqueIndex("web_orders_order_idx").on(t.orderId)],
);
