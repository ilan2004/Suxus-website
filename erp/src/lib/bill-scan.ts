import "server-only";

/*
 * Scan bill: reads a supplier bill (photos or a PDF) with a Gemini text/vision model that answers in JSON — not the
 * try-on image model. The key is GEMINI_API_KEY (server only). Every read is logged in bill_scans with its tokens and
 * cost, apart from the try-on budget. Nothing is saved to purchases or stock here: the owner reviews and saves.
 */

/** Gemini text/vision model. Override with GEMINI_BILL_MODEL. */
export const BILL_MODEL = process.env.GEMINI_BILL_MODEL || "gemini-3.8-flash";
const API = "https://generativelanguage.googleapis.com/v1beta/interactions";
const API_REVISION = "2026-05-20";

/**
 * Paid-tier prices of gemini-3.8-flash per 1M tokens (aistudio.google.com/docs/pricing, checked 18 Dec 2026):
 * $0.75 input / $3.75 output (thinking included) through 31 Dec 2026; $1.50 / $7.50 from 1 Jan 2027.
 */
function pricePerM(at = new Date()) {
  return at < new Date("2027-01-01T00:00:00Z") ? { input: 0.75, output: 3.75 } : { input: 1.5, output: 7.5 };
}

export type ScannedItem = {
  name: string | null;
  qty: number | null;
  /** "metre", "piece", or the unit as printed */
  unit: string | null;
  rate: number | null;
  amount: number | null;
  /** MRP per unit when the bill prints one for this item */
  mrp: number | null;
};
export type ScannedBill = {
  supplierName: string | null;
  supplierGstin: string | null;
  supplierPhone: string | null;
  billNo: string | null;
  billDate: string | null;
  items: ScannedItem[];
  discount: number | null;
  freight: number | null;
  gst: number | null;
  roundOff: number | null;
  total: number | null;
  /** fields the model could not read with certainty, e.g. "total", "items[2].rate" */
  unclear: string[];
  notes: string | null;
};

const num = { type: ["number", "null"] };
const str = { type: ["string", "null"] };
const SCHEMA = {
  type: "object",
  properties: {
    supplier_name: { ...str, description: "Seller / supplier name as printed at the top of the bill" },
    supplier_gstin: { ...str, description: "Supplier GSTIN, 15 characters, exactly as printed" },
    supplier_phone: str,
    bill_no: { ...str, description: "Invoice / bill number exactly as printed" },
    bill_date: { ...str, description: "Bill date as YYYY-MM-DD. Indian bills write the day first (12/11/2026 = 12 November 2026)" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { ...str, description: "Item description as printed (quality, design, shade) — as text, even when it is only a number like 1116" },
          qty: { ...num, description: "Quantity as printed" },
          unit: { ...str, description: "metre for m / mtr / mtrs / meter; piece for pcs / nos / no / box; otherwise the unit as printed" },
          rate: { ...num, description: "Rate per unit as printed" },
          amount: { ...num, description: "Line amount as printed" },
          mrp: { ...num, description: "MRP per unit for this item if the bill prints an MRP column or value; null if not printed" },
        },
        required: ["name", "qty", "unit", "rate", "amount"],
      },
    },
    discount: { ...num, description: "Total discount on the bill, as a positive number" },
    freight: { ...num, description: "Freight, packing, transport or other charges added to the bill" },
    gst: { ...num, description: "Total GST on the bill (CGST + SGST, or IGST)" },
    round_off: { ...num, description: "Round off as printed: positive if added, negative if taken off" },
    total: { ...num, description: "Grand total / net amount payable as printed" },
    unclear: {
      type: "array",
      items: { type: "string" },
      description: 'Every field that is blurred, cut off, handwritten unclearly or not certain, e.g. "total", "bill_no", "items[2].rate"',
    },
    notes: { ...str, description: "Anything the reader should check, in one short sentence" },
  },
  required: ["supplier_name", "bill_no", "bill_date", "items", "discount", "freight", "gst", "round_off", "total", "unclear"],
};

const PROMPT = `You are reading a supplier's bill (tax invoice) for a tailoring and fabric shop in Kerala, India.
Copy what is PRINTED on the bill into the JSON. Rules:
- Never guess, estimate or calculate a value. If a value is missing, cut off, blurred, covered or you are not certain of every digit, give null and add its field name to "unclear".
- Do not correct the bill: if qty x rate does not equal the printed amount, or the lines do not add up to the total, copy the printed figures as they are.
- One entry in "items" per printed item line, in the printed order. Do not include tax, discount, freight or round-off lines as items.
- Numbers only (no commas, no currency signs). Rates and amounts in rupees.
- If more than one page or photo is given, they are pages of the same bill.
- If this is not a bill, return nulls, an empty items list and say so in "notes".`;

export class BillScanError extends Error {
  constructor(
    public code: "config" | "timeout" | "busy" | "api" | "unreadable",
    message: string,
  ) {
    super(message);
  }
}

/** The last text block anywhere in the response (output_text, outputs[] or steps[].content[]). */
function findText(o: unknown): string | null {
  const direct = (o as { output_text?: unknown })?.output_text;
  if (typeof direct === "string" && direct.trim()) return direct;
  let found: string | null = null;
  const walk = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    const r = v as Record<string, unknown>;
    if (r.type === "text" && typeof r.text === "string" && r.text.trim()) found = r.text;
    for (const k of Object.keys(r)) if (k !== "data") walk(r[k]);
  };
  walk((o as { outputs?: unknown; steps?: unknown })?.outputs ?? (o as { steps?: unknown })?.steps ?? o);
  return found;
}

function tokens(res: unknown) {
  const u = (res as { usage?: Record<string, unknown> })?.usage ?? {};
  const n = (...k: string[]) => {
    for (const x of k) if (typeof u[x] === "number") return u[x] as number;
    return null;
  };
  return {
    input: n("total_input_tokens", "input_tokens", "prompt_token_count"),
    output: n("total_output_tokens", "output_tokens", "candidates_token_count"),
    thinking: n("total_thought_tokens", "thought_tokens", "thoughts_token_count") ?? 0,
  };
}

const toNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v.replace(/[,₹\s]/g, ""))) ? Number(v.replace(/[,₹\s]/g, "")) : null);
/** Text as printed; a value given as a number (item "1116", bill no. 1024) is kept as its text, never dropped. */
const toStr = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" && v.trim() ? v.trim() : null);
const toDate = (v: unknown) => {
  const s = toStr(v);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))) return s;
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/); // day first
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
};

/** The model's JSON → the review form's draft. Anything not of the right type becomes blank (never invented). */
export function toBill(raw: unknown): ScannedBill {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const unclear = Array.isArray(r.unclear) ? r.unclear.filter((x): x is string => typeof x === "string") : [];
  const date = toDate(r.bill_date);
  if (r.bill_date && !date && !unclear.includes("bill_date")) unclear.push("bill_date");
  const items = (Array.isArray(r.items) ? r.items : []).map((x) => {
    const i = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    return { name: toStr(i.name), qty: toNum(i.qty), unit: toStr(i.unit), rate: toNum(i.rate), amount: toNum(i.amount), mrp: toNum(i.mrp) };
  });
  return {
    supplierName: toStr(r.supplier_name),
    supplierGstin: toStr(r.supplier_gstin)?.toUpperCase().replace(/\s/g, "") ?? null,
    supplierPhone: toStr(r.supplier_phone),
    billNo: toStr(r.bill_no),
    billDate: date,
    items,
    discount: toNum(r.discount),
    freight: toNum(r.freight),
    gst: toNum(r.gst),
    roundOff: toNum(r.round_off),
    total: toNum(r.total),
    unclear,
    notes: toStr(r.notes),
  };
}

/** Reads one bill (its pages / photos). Throws BillScanError; returns the draft, token counts and the cost. */
export async function readBill(files: { data: Buffer; mime: string }[]) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new BillScanError("config", "GEMINI_API_KEY is not set");
  let r: Response;
  try {
    r = await fetch(API, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json", "Api-Revision": API_REVISION },
      body: JSON.stringify({
        model: BILL_MODEL,
        input: [
          { type: "text", text: PROMPT },
          ...files.map((f) => (f.mime === "application/pdf" ? { type: "document", mime_type: f.mime, data: f.data.toString("base64") } : { type: "image", mime_type: f.mime, data: f.data.toString("base64") })),
        ],
        response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
      }),
      signal: AbortSignal.timeout(110_000),
    });
  } catch (e) {
    const name = (e as Error).name;
    throw new BillScanError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "api", (e as Error).message);
  }
  const text = await r.text();
  if (r.status === 429 || r.status === 503) throw new BillScanError("busy", `${r.status} ${text.slice(0, 300)}`);
  if (r.status === 401 || r.status === 403 || /api key|API_KEY|billing|PERMISSION_DENIED/i.test(text)) throw new BillScanError("config", `${r.status} ${text.slice(0, 300)}`);
  if (!r.ok) throw new BillScanError("api", `${r.status} ${text.slice(0, 300)}`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new BillScanError("api", "response is not JSON");
  }
  const t = tokens(json);
  const p = pricePerM();
  const costUsd = Math.round((((t.input ?? 0) * p.input + ((t.output ?? 0) + t.thinking) * p.output) / 1e6) * 10000) / 10000;
  const out = findText(json);
  let parsed: unknown;
  try {
    parsed = out ? JSON.parse(out.replace(/^```(?:json)?\s*|\s*```$/g, "")) : null;
  } catch {
    parsed = null;
  }
  if (!parsed) throw Object.assign(new BillScanError("unreadable", `no JSON in the answer: ${(out ?? text).slice(0, 200)}`), { costUsd, tokens: t });
  return { bill: toBill(parsed), raw: parsed, costUsd, tokens: t };
}
