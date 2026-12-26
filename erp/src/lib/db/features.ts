import "server-only";
import { sql } from "drizzle-orm";
import { getDb } from "./index";

/**
 * Which newer features the database can serve — i.e. which migrations have run. Checked once per server instance
 * (a "yes" never changes back; a "no" is checked again after a minute, so a late migration is picked up).
 *   stock    0019  Add stock / Adjust stock          fabrics.opening_mtr, fabric_stock_moves
 *   wearers  0020  Wearers                           wearers, measurements.wearer_id, order_items.wearer_id
 *   simple   0021  Simple measurement mode           staff.simple_mode, measurement_drafts
 *   jobSlip  0022  Bundle label + job slip PDF       job_slip_links, job_slip_events
 *   itemFabric 0023 Fabric per order item (fabric requirement)   order_item_fabrics
 *   variant  0024  Garment variant on the order item   order_items.variant
 *   prices   0025  Stitching price list               stitching_prices, order_items.list_rate, bulk_order_items.list_rate
 *   pocket   0026  Pocket options on a shirt record   measurements.pocket, measurement_drafts.pocket
 *   tryon    0027  AI fabric try-on                   tryon_images, tryon_generations
 *   tryonLeads 0028 Try-on enquiries ("I want this")  tryon_enquiries
 *   tryonTv  0029  Shop TV (customer's choice)        tryon_generations.on_display
 *   tryonStyle 0030 Styling choices (sleeve/tuck/pocket) tryon_generations.sleeve
 *   combo    0031  Shirt + trouser combinations       fabrics.suitable_for, fabrics.colour_bucket
 *   tryonPant 0032 Shirt + pant in one image          tryon_generations.pant_fabric_id
 *   tryonWeb  0033 Website try-on limits + WhatsApp codes  tryon_generations.source
 *   webOrders 0034 Orders from the website (measurements)  web_orders
 *   pantStyle 0035 Pant style on a pant record         measurements.pant_style
 *   pantDraft 0036 Pant style in simple-mode drafts     measurement_drafts.pant_style
 *   corporate 0040 Corporate orders (company bill, staff collect)  corporate_orders, corporate_staff, embroidered_pieces
 *   itemMeasure 0056 Chosen measurement per order item   order_item_measurements
 *   coOrder  0041  A staff member's stitching order billed to the company  corporate_staff.order_id
 *   accounting 0044 Accounts: added accounts + manual journal entries   accounts, journal_entries, journal_lines
 *   journalStatus 0044 Draft / posted / voided journal vouchers   journal_entries.status
 *   banking 0044 Bank accounts, contra entries, reconciliation   bank_accounts, bank_reconciliations, journal_entries.voucher_type
 */
export type Features = { stock: boolean; wearers: boolean; simple: boolean; jobSlip: boolean; itemFabric: boolean; variant: boolean; prices: boolean; pocket: boolean; tryon: boolean; tryonLeads: boolean; tryonTv: boolean; tryonStyle: boolean; combo: boolean; tryonPant: boolean; tryonWeb: boolean; webOrders: boolean; pantStyle: boolean; pantDraft: boolean; webOrderLink: boolean; catalogue: boolean; procurement: boolean; corporate: boolean; accounting: boolean; journalStatus: boolean; banking: boolean; coOrder: boolean; itemMeasure: boolean };

const NEEDS: Record<keyof Features, string[]> = {
  stock: ["fabrics.opening_mtr", "fabrics.opening_cost_per_mtr", "fabric_stock_moves.id"],
  wearers: ["wearers.id", "measurements.wearer_id", "order_items.wearer_id"],
  simple: ["staff.simple_mode", "measurement_drafts.id"],
  jobSlip: ["job_slip_links.token", "job_slip_events.id"],
  itemFabric: ["order_item_fabrics.order_item_id", "order_item_fabrics.fabric_id"],
  itemMeasure: ["order_item_measurements.order_item_id", "order_item_measurements.measurement_id"],
  variant: ["order_items.variant"],
  prices: ["stitching_prices.id", "order_items.list_rate", "order_items.rate_changed_by", "bulk_order_items.variant", "bulk_order_items.list_rate", "bulk_order_items.rate_changed_by"],
  pocket: ["measurements.pocket", "measurement_drafts.pocket"],
  tryon: ["tryon_images.data", "tryon_generations.cost_usd"],
  tryonLeads: ["tryon_enquiries.contacted"],
  tryonTv: ["tryon_generations.on_display", "tryon_generations.display_at"],
  tryonStyle: ["tryon_generations.sleeve", "tryon_generations.tuck", "tryon_generations.pocket"],
  combo: ["fabrics.suitable_for", "fabrics.colour_bucket"],
  tryonPant: ["tryon_generations.pant_fabric_id", "tryon_generations.pant_variant"],
  tryonWeb: ["tryon_generations.source", "tryon_generations.code"],
  webOrders: ["web_orders.items", "web_orders.status"],
  pantStyle: ["measurements.pant_style"],
  pantDraft: ["measurement_drafts.pant_style"],
  accounting: ["accounts.code", "accounts.grp", "journal_entries.entry_no", "journal_lines.account_code"],
  journalStatus: ["journal_entries.status", "journal_entries.void_reason"],
  banking: ["bank_accounts.account_code", "bank_accounts.opening_balance", "bank_reconciliations.cleared", "journal_entries.voucher_type", "journal_entries.reference"],
  coOrder: ["corporate_staff.order_id"],
  corporate: ["corporate_orders.order_no", "corporate_staff.cut_emb_qty", "embroidered_pieces.qty_used", "corporate_payments.amount"],
  procurement: ["procurement_requests.req_no", "procurement_responses.request_id", "procurement_pos.po_no", "procurement_po_lines.po_id"],
  catalogue: ["catalogue_versions.source_pdf", "catalogue_items.review_status", "catalogue_items.image_sha256", "catalogue_source_pending.status"],
  webOrderLink: ["orders.web_order_id", "web_orders.order_id", "web_orders.country_iso", "web_orders.country_name", "web_orders.country_dial"],
};

const g = globalThis as unknown as { __suxusFeatures?: { at: number; f: Features } };

export async function features(): Promise<Features> {
  const c = g.__suxusFeatures;
  const all = c && Object.values(c.f).every(Boolean);
  if (c && (all || Date.now() - c.at < 60_000)) return c.f;
  let f: Features = { stock: false, wearers: false, simple: false, jobSlip: false, itemFabric: false, variant: false, prices: false, pocket: false, tryon: false, tryonLeads: false, tryonTv: false, tryonStyle: false, combo: false, tryonPant: false, tryonWeb: false, webOrders: false, pantStyle: false, pantDraft: false, webOrderLink: false, catalogue: false, procurement: false, corporate: false, accounting: false, journalStatus: false, banking: false, coOrder: false, itemMeasure: false };
  try {
    const db = await getDb();
    const res = await db.execute(sql`select table_name || '.' || column_name as k from information_schema.columns where table_schema = current_schema()
      and table_name in ('fabrics', 'fabric_stock_moves', 'wearers', 'measurements', 'order_items', 'staff', 'measurement_drafts', 'job_slip_links', 'job_slip_events', 'order_item_fabrics', 'order_item_measurements', 'stitching_prices', 'bulk_order_items', 'tryon_images', 'tryon_generations', 'tryon_enquiries', 'web_orders', 'orders', 'catalogue_versions', 'catalogue_items', 'catalogue_source_pending', 'procurement_requests', 'procurement_responses', 'procurement_pos', 'procurement_po_lines', 'corporate_orders', 'corporate_staff', 'embroidered_pieces', 'corporate_payments', 'accounts', 'journal_entries', 'journal_lines', 'bank_accounts', 'bank_reconciliations')`);
    const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as { k: string }[];
    const have = new Set(rows.map((r) => r.k));
    f = Object.fromEntries(Object.entries(NEEDS).map(([k, cols]) => [k, cols.every((x) => have.has(x))])) as Features;
    // Simple mode keeps drafts per person (wearer); job slips name the person — both build on Wearers
    f.simple = f.simple && f.wearers;
    f.jobSlip = f.jobSlip && f.wearers;
    // prices match garment AND variant
    f.prices = f.prices && f.variant;
    f.coOrder = f.coOrder && f.corporate;
  } catch (e) {
    console.error("[features] check failed — newer features off", e);
  }
  g.__suxusFeatures = { at: Date.now(), f };
  return f;
}
