/*
 * How much cloth a fabric is offered in. Cloth by the metre: one shirt or one trouser, by the fabric's Type in the ERP
 * (never guessed from its name); both lengths are set in ERP → Settings → Shop & bills. Cloth in pieces and gift boxes:
 * whole pieces, never metres. The card, the details, the cart, the "Stitch it" page and the messages all use this.
 */
export type Lengths = { shirt: number; trouser: number };
export const DEFAULT_LENGTHS: Lengths = { shirt: 1.6, trouser: 1.3 };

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

const COUNT = ["", "one", "two", "three", "four", "five"];
/** "1.3 m – one trouser", "3.2 m – two shirts"; when less is left than one garment takes: "Only 1.2 m left". */
export function lengthNote(f: Sized, l: Lengths, qty: number | null): string | null {
  if (f.unit === "piece") return null;
  const one = oneLength(f, l);
  if (one && f.available != null && f.available < one) return `Only ${f.available} m left`;
  if (qty == null) return null;
  const n = one ? garmentsIn(qty, one) : 0;
  return n ? `${amount(f, qty)} – ${COUNT[n] ?? n} ${cutOf(f)}${n > 1 ? "s" : ""}` : amount(f, qty);
}
