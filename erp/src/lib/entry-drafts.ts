import { z } from "zod";
import { billDifferences } from "./bill-check";

/*
 * Entries an AI app (Claude / ChatGPT) prepares for the owner. A draft is only a note: it is in no total, no stock and
 * no account until the owner presses Approve, which saves it through the same actions the ERP's own forms use.
 */

export const DRAFT_KINDS = ["supplier", "purchase", "fabric_bill", "supplier_payment", "setup_expense"] as const; // also the order they are approved in
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const KIND_LABEL: Record<DraftKind, { en: string; ml: string }> = {
  supplier: { en: "New supplier", ml: "പുതിയ സപ്ലയർ" },
  purchase: { en: "Purchase", ml: "വാങ്ങൽ" },
  fabric_bill: { en: "Fabric bill + stock", ml: "തുണി ബിൽ + സ്റ്റോക്ക്" },
  supplier_payment: { en: "Supplier payment", ml: "സപ്ലയർക്ക് കൊടുത്തത്" },
  setup_expense: { en: "Setup expense", ml: "ഒരുക്കൽ ചെലവ്" },
};

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s), "No such date");
const text = (max = 300) => z.string().trim().max(max);
const opt = (about: string, max = 300) => text(max).optional().describe(about);
const rupee = z.number().finite().min(0).max(1e8);
const supplierName = text(120).min(1).describe("The supplier's name as it is in Suppliers, or as it is in a supplier draft made before this");

export const SHAPES = {
  supplier: z.object({
    name: text(120).min(1),
    type: opt('e.g. "Fabric supplier", "Supplier", "Shop"'),
    place: opt("Town"),
    phone: opt("Phone number(s)"),
    gstNo: opt("GSTIN"),
    upi: opt("UPI ID"),
    bank: opt("Bank account"),
    supplies: opt("What they supply"),
    notes: opt("Notes", 1000),
  }),
  setup_expense: z.object({
    date: day,
    category: text(80).min(1).describe("One of the ERP's setup categories, e.g. Transport"),
    description: text(500).min(1),
    amount: rupee.positive(),
    paidTo: opt("Who got the money"),
    paidBy: text(80).min(1).describe("Who paid: a partner's name (it adds to their capital) or Business Account (it leaves the cash book)"),
    mode: text(40).min(1).describe("Cash, GPay/UPI, Card, Bank Transfer"),
    billNo: opt("Bill number, only when there is a bill"),
    remarks: opt("Breakdown, UPI reference and so on", 1000),
  }),
  purchase: z.object({
    supplier: supplierName,
    date: day,
    invoiceNo: opt("Bill number"),
    description: text(1000).min(1).describe("What was bought, with quantities"),
    qty: rupee.positive().describe("1 when the bill has several items"),
    rate: rupee.describe("Per unit before GST; for a bill with several items the amount before GST"),
    gstPct: z.number().min(0).max(28).describe("0 when the prices include tax and the bill does not show GST"),
    remarks: opt("Remarks", 1000),
  }),
  fabric_bill: z.object({
    supplier: supplierName,
    date: day,
    invoiceNo: opt("Bill number"),
    lines: z
      .array(
        z.object({
          brand: text(160).min(1).describe("Name / quality of the cloth"),
          shade: opt("Colour / design"),
          composition: text(80).min(1).describe("One of the ERP's compositions (it decides the code), e.g. Linen, Cotton, Other"),
          type: opt("Shirting or Suiting"),
          unit: z.enum(["metre", "piece"]),
          qty: z.number().positive().max(100000),
          rate: rupee.describe("Cost per metre / piece before GST"),
          saleRate: rupee.describe("Selling price per metre / piece; 0 when not fixed yet"),
          remarks: opt("Remarks kept on the fabric"),
        }),
      )
      .min(1)
      .max(60),
    discount: rupee.optional(),
    freight: rupee.optional(),
    gst: rupee.optional().describe("GST in rupees, all together"),
    roundOff: z.number().min(-100).max(100).optional(),
    total: rupee.positive().describe("The bill total as printed"),
  }),
  supplier_payment: z.object({
    supplier: supplierName,
    date: day,
    amount: rupee.positive(),
    mode: text(40).min(1).describe("Cash, GPay/UPI, Card, Bank Transfer"),
    ref: opt("UPI / bank reference"),
    paidBy: text(80).min(1).describe("Who paid: a partner's name (it adds to their capital) or Business Account (it leaves the cash book)"),
    note: opt("Note"),
  }),
} satisfies Record<DraftKind, z.ZodType>;

export type DraftData = { [K in DraftKind]: z.output<(typeof SHAPES)[K]> };
export type FabricBillLine = DraftData["fabric_bill"]["lines"][number];

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Money of the draft, as it will be saved (null for a supplier). */
export function draftAmount(kind: DraftKind, data: unknown): number | null {
  if (kind === "supplier") return null;
  if (kind === "purchase") {
    const d = data as DraftData["purchase"];
    const taxable = r2(d.qty * d.rate);
    return r2(taxable + r2((taxable * d.gstPct) / 100));
  }
  if (kind === "fabric_bill") return (data as DraftData["fabric_bill"]).total;
  return (data as DraftData["setup_expense"]).amount;
}

export function draftTitle(kind: DraftKind, data: unknown): string {
  if (kind === "supplier") return (data as DraftData["supplier"]).name;
  if (kind === "setup_expense") return (data as DraftData["setup_expense"]).description;
  return (data as DraftData["purchase"]).supplier;
}

/** The bill of a fabric_bill draft in the form Scan bill saves. */
export function billOf(d: DraftData["fabric_bill"]) {
  return {
    lines: d.lines.map((l, i) => ({ lineNo: i + 1, name: [l.brand, l.shade].filter(Boolean).join(" "), qty: l.qty, unit: l.unit, rate: l.rate, amount: r2(l.qty * l.rate) })),
    discount: d.discount ?? 0,
    freight: d.freight ?? 0,
    gst: d.gst ?? 0,
    roundOff: d.roundOff ?? 0,
    total: d.total,
  };
}

export type DraftLists = { setupCategory: string[]; partner: string[]; paymentMode: string[]; compositions: string[] };

/** Reads and checks a draft's fields against the ERP's own lists. Used when it is made, edited and approved. */
export function checkDraft<K extends DraftKind>(kind: K, input: unknown, lists: DraftLists): { ok: true; data: DraftData[K] } | { ok: false; error: string } {
  const p = SHAPES[kind].safeParse(input);
  if (!p.success) return { ok: false, error: `${p.error.issues[0].path.join(".") || "Form"}: ${p.error.issues[0].message}` };
  const wrong = (field: string, v: string, list: string[]) => `${field}: "${v}" is not in the ERP's list (${list.join(", ")})`;
  const modes = lists.paymentMode.filter((m) => m !== "Credit (Due)");
  const d = p.data as Partial<DraftData["setup_expense"] & DraftData["fabric_bill"]>;
  if (kind === "setup_expense" && !lists.setupCategory.includes(d.category!)) return { ok: false, error: wrong("category", d.category!, lists.setupCategory) };
  if (kind === "setup_expense" || kind === "supplier_payment") {
    if (!lists.partner.includes(d.paidBy!)) return { ok: false, error: wrong("paidBy", d.paidBy!, lists.partner) };
    if (!modes.includes(d.mode!)) return { ok: false, error: wrong("mode", d.mode!, modes) };
  }
  if (kind === "fabric_bill") {
    const bill = p.data as DraftData["fabric_bill"];
    for (const [i, l] of bill.lines.entries()) {
      if (!lists.compositions.includes(l.composition)) return { ok: false, error: wrong(`line ${i + 1} composition`, l.composition, lists.compositions) };
      if (l.unit === "piece" && !Number.isInteger(l.qty)) return { ok: false, error: `line ${i + 1}: pieces are whole numbers` };
    }
    const diff = billDifferences(billOf(bill));
    if (!diff.ok) return { ok: false, error: `Items − discount + freight + GST ± round off = ₹${diff.sum}, but the total says ₹${bill.total}` };
  }
  return { ok: true, data: p.data as DraftData[K] };
}
