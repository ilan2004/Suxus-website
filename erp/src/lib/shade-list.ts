/**
 * "Sky blue 20, Grey 25, White 15" (commas or one per line) → shades with their quantity, for splitting one bill line
 * into several items at once. A shade without a number gets null; when no shade has a number the line is shared equally.
 */
export type ShadeQty = { shade: string; qty: number | null };

export function parseShades(text: string): ShadeQty[] {
  return text
    .split(/[\n,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const m = t.match(/^(.*?)[\s:=–-]*(\d+(?:\.\d+)?)\s*(?:m|mtr|mtrs|meter|meters|metre|metres|pc|pcs|nos?|മീ\.?|മീറ്റർ)?\.?$/i);
      if (m && m[1].trim()) return { shade: m[1].trim().replace(/[\s:=–-]+$/, ""), qty: Number(m[2]) };
      return { shade: t, qty: null };
    });
}

/** Quantities for the shades: as typed, or the line shared equally (whole pieces, the remainder to the first). */
export function shadeQuantities(list: ShadeQty[], lineQty: number, piece: boolean): number[] {
  if (!list.length) return [];
  if (list.some((s) => s.qty != null)) return list.map((s) => s.qty ?? 0);
  if (piece) {
    const each = Math.floor(lineQty / list.length);
    return list.map((_, i) => each + (i === 0 ? lineQty - each * list.length : 0));
  }
  const each = Math.floor((lineQty / list.length) * 100) / 100;
  return list.map((_, i) => (i === 0 ? Math.round((lineQty - each * (list.length - 1)) * 100) / 100 : each));
}
