/*
 * How much cloth a fabric is offered in. Cloth by the metre: one shirt or one trouser, by the fabric's Type in the ERP
 * (never guessed from its name); both lengths are set in ERP → Settings → Shop & bills. Cloth in pieces and gift boxes:
 * whole pieces, never metres. The card, the details, the cart, the "Stitch it" page and the messages all use this.
 */
export type Lengths = { shirt: number; trouser: number };
export const DEFAULT_LENGTHS: Lengths = { shirt: 1.6, trouser: 1.3 };

/** Our cloth is 58 inches wide, unless the ERP name or description says another width. */
export const USUAL_WIDTH = 58;
const INCHES = /(?:\bwidth\s*:?\s*(\d{2})\b)|(?:\b(\d{2})\s*(?:inch(?:es)?\b|["″”]|''))/i;
/** Width in inches ("width 42", "36” Fabric", "44 inches wide" in the ERP text); null for a gift box or set (a piece with no length). */
export function widthOf(f: Sized & { name: string; description?: string | null; pieceMtr?: number | null }): number | null {
  if (f.unit === "piece" && !f.pieceMtr) return null;
  for (const text of [f.name, f.description ?? ""]) {
    const m = INCHES.exec(text);
    const n = m && Number(m[1] ?? m[2]);
    if (n && n >= 27 && n <= 72) return n;
  }
  return USUAL_WIDTH;
}

/** Cloth for one shirt in a large size. */
export const LARGE_SHIRT = 1.8;

export type Sized = {
  unit?: "metre" | "piece";
  kind?: "Shirting" | "Suiting";
  /** from the ERP Type; null = Type is blank or neither: the customer chooses the length (older ERP: missing) */
  cut?: "shirt" | "trouser" | null;
  available?: number;
};

export const r1 = (n: number) => Math.round(n * 10) / 10;
export const cutOf = (f: Sized) => (f.cut !== undefined ? f.cut : f.kind === "Suiting" ? "trouser" : "shirt");

/** Metres for one garment of this cloth; null for pieces, and when the Type does not say. */
export function oneLength(f: Sized, l: Lengths): number | null {
  const cut = f.unit === "piece" ? null : cutOf(f);
  return cut && l[cut];
}

/** What the button starts with: 1 piece, or the length for one garment (never more than is left); null = to be chosen. */
export function startQty(f: Sized, l: Lengths): number | null {
  if (f.unit === "piece") return 1;
  const one = oneLength(f, l);
  return one && Math.min(one, f.available ?? one);
}

/** "1.3 m" / "1 piece" / "2 pieces" */
export const amount = (f: Sized, qty: number) => (f.unit === "piece" ? `${qty} ${qty === 1 ? "piece" : "pieces"}` : `${r1(qty)} m`);

/** How many garments a length is enough for. */
export const garmentsIn = (qty: number, one: number) => Math.floor(Math.round(qty * 10) / Math.round(one * 10));

/** The lengths offered as buttons (never more than is left): a shirt, a large shirt, two shirts — or one trouser, two trousers. */
export function presetsFor(f: Sized, l: Lengths): { m: number; label: string }[] {
  const one = oneLength(f, l);
  if (!one) return [];
  const shirt = cutOf(f) === "shirt";
  const list = [
    { m: one, label: shirt ? "Shirt" : "Trouser" },
    ...(shirt && LARGE_SHIRT > one ? [{ m: LARGE_SHIRT, label: "Shirt (L)" }] : []),
    { m: r1(one * 2), label: shirt ? "2 shirts" : "2 trousers" },
  ];
  return list.filter((p) => p.m <= (f.available ?? p.m));
}

const COUNT = ["", "one", "two", "three", "four", "five"];
/** "1.3 m – one trouser", "3.2 m – two shirts"; when less is left than one garment takes: "Only 1.2 m left". */
export function lengthNote(f: Sized, l: Lengths, qty: number | null): string | null {
  if (f.unit === "piece") return null;
  const one = oneLength(f, l);
  if (one && f.available != null && f.available < one) return `Only ${f.available} m left`;
  if (qty == null) return null;
  if (one && cutOf(f) === "shirt" && qty === LARGE_SHIRT && qty > one) return `${amount(f, qty)} – one large shirt`;
  const n = one ? garmentsIn(qty, one) : 0;
  return n ? `${amount(f, qty)} – ${COUNT[n] ?? n} ${cutOf(f)}${n > 1 ? "s" : ""}` : amount(f, qty);
}
