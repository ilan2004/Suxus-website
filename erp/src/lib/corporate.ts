/* Corporate orders — rules shared by the screens and the server (no database access here). */

export const CO_ORDER_STATUSES = ["Measuring", "Cutting", "Stitching", "Part Ready", "All Ready", "Part Delivered", "Delivered", "Billed", "Paid"] as const;
export type CoOrderStatus = (typeof CO_ORDER_STATUSES)[number];

/** Per staff member. Cutting a garment takes its fabric and embroidered logo piece out of stock. */
export const CO_STAFF_STATUSES = ["Measured", "Cut", "Stitched", "Ready", "Collected"] as const;
export type CoStaffStatus = (typeof CO_STAFF_STATUSES)[number];

export const staffRank = (s: string) => Math.max(0, CO_STAFF_STATUSES.indexOf(s as CoStaffStatus));
/** From "Cut" on, the garment's fabric and logo piece have left stock. */
export const isCut = (s: string) => staffRank(s) >= 1;

export const CO_ML: Record<string, string> = {
  Measured: "അളവെടുത്തു",
  Cut: "കട്ട് ചെയ്തു",
  Stitched: "തയ്ച്ചു",
  Ready: "റെഡി",
  Collected: "കൊണ്ടുപോയി",
};

/** "18 staff · 11 ready · 7 pending collection" — the header line. Ready = ready or already collected. */
export function staffSummary(rows: { status: string }[]) {
  const ready = rows.filter((r) => r.status === "Ready").length;
  const collected = rows.filter((r) => r.status === "Collected").length;
  return {
    staff: rows.length,
    ready: ready + collected,
    pending: ready,
    collected,
    notReady: rows.length - ready - collected,
  };
}

/** The order's status follows its staff while it is still in work; Billed and Paid are only ever set by hand. */
export function rollUpStatus(current: string, rows: { status: string }[]): string {
  if (current === "Billed" || current === "Paid" || rows.length === 0) return current;
  const all = (s: CoStaffStatus) => rows.every((r) => staffRank(r.status) >= staffRank(s));
  const any = (s: CoStaffStatus) => rows.some((r) => staffRank(r.status) >= staffRank(s));
  if (all("Collected")) return "Delivered";
  if (any("Collected")) return "Part Delivered";
  if (all("Ready")) return "All Ready";
  if (any("Ready")) return "Part Ready";
  if (any("Stitched")) return "Stitching";
  if (any("Cut")) return "Cutting";
  return "Measuring";
}

/** The Malayalam "your uniform is ready" message to the staff member himself (no amount — he does not pay). */
export function readyMessage(s: { staffName: string; item: string; qty: number; orderNo: string }) {
  return [
    "SUXUS | Heritage Tailor",
    `${s.staffName} സാർ, താങ്കളുടെ യൂണിഫോം തയ്യാറായി.`,
    `${s.item} — ${s.qty} എണ്ണം · ഓർഡർ ${s.orderNo}`,
    "കടയിൽ വന്ന് വാങ്ങാം. സമയം: തിങ്കൾ–ശനി, 9 AM – 9 PM",
    "SUXUS Heritage Tailor, കടൂർ കോംപ്ലക്സ്, പള്ളിക്കൽ ബസാർ",
    "ഫോൺ: 95443 76072",
  ].join("\n");
}

export const tagNoFor = (orderNo: string, slNo: number) => `${orderNo}-${String(slNo).padStart(2, "0")}`;

export const EMB_SUPPLIER = "Blue Chip Computerised Embroidery, Chelembra";
/** What one embroidered logo piece costs us (₹) — the default for a new batch. */
export const EMB_COST = 30;

/**
 * The company bill: staff billed at the rate, staff whose own stitching order the company pays, the embroidered logo
 * pieces (every staff piece when the order has a logo) at the logo charge, less the discount (₹ or %).
 */
export function companyBill(o: { rate: number; logoRate: number; embroideryCode: string | null; discountType: string; discountValue: number }, x: { pieces: number; ratePieces: number; ordersDue: number }) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const rateTotal = r2(x.ratePieces * o.rate);
  const logoPieces = o.embroideryCode ? x.pieces : 0;
  const logoTotal = r2(logoPieces * o.logoRate);
  const gross = r2(rateTotal + x.ordersDue + logoTotal);
  const discount = r2(Math.min(gross, o.discountType === "percent" ? (gross * o.discountValue) / 100 : o.discountValue));
  return { rateTotal, logoPieces, logoTotal, gross, discount, total: r2(gross - discount) };
}
