/**
 * Price list → items. Reads a pasted list (copied from a PDF / Excel / WhatsApp), one item per line, and suggests the
 * matching item for each line. Nothing here saves anything: the page shows a preview and the owner presses Apply.
 */

export type ListLine = { line: number; text: string; name: string; qty: number | null; price: number };

const NUM_RE = /\d[\d,]*(?:\.\d+)?/g;
const toNum = (s: string) => Number(s.replace(/,/g, ""));

/**
 * One line per item. The price is the per-piece figure: when a line ends "qty price total" (qty × price = total)
 * the middle one; otherwise the last number. A leading serial number ("1", "12.") is dropped.
 */
export function parseList(text: string): ListLine[] {
  const out: ListLine[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const t = raw.replace(/[₹■]/g, " ").replace(/\s+/g, " ").trim();
    if (!t || /grand\s*total|^total\b|^no\.?\s+item/i.test(t)) return;
    const body = t.replace(/^\d{1,3}[.)]?\s+(?=\D)/, ""); // serial number
    // numbers at the end of the line (after the name)
    // (a number glued to "-", "/" or "." is part of a design no. like D.NO-584 or 3085-3090, never a price)
    const tail = body.match(/(?:^|\s)((?:\d[\d,]*(?:\.\d+)?\s*)+)$/);
    if (!tail) return;
    const nums = (tail[1].match(NUM_RE) ?? []).map(toNum);
    let name = body.slice(0, body.length - tail[0].length).trim();
    let qty: number | null = null;
    let price: number;
    if (nums.length >= 3 && Math.abs(nums[nums.length - 3] * nums[nums.length - 2] - nums[nums.length - 1]) < 1) {
      qty = nums[nums.length - 3];
      price = nums[nums.length - 2];
      // numbers before qty belong to the name (e.g. a design number)
      if (nums.length > 3) name = `${name} ${nums.slice(0, -3).join(" ")}`.trim();
    } else {
      price = nums[nums.length - 1];
      if (nums.length > 1) name = `${name} ${nums.slice(0, -1).join(" ")}`.trim();
    }
    name = name.replace(/([–-])\s+(\d)/g, "$1$2").replace(/[,:;\-–]+$/, "").trim();
    if (!name || !(price > 0)) return;
    out.push({ line: i + 1, text: t, name, qty, price });
  });
  return out;
}

const SIZES = new Set(["xs", "s", "m", "l", "xl", "xxl", "xxxl", "2xl", "3xl", "4xl", "free"]);
const STOP = new Set(["men", "mens", "men's", "gents", "ladies", "the", "and", "for", "pc", "pcs", "piece"]);

function tokens(s: string) {
  return s
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .split(/[^a-z0-9/]+/)
    .flatMap((t) => (t.includes("/") ? [t, ...t.split("/")] : [t]))
    .filter((t) => t && !STOP.has(t));
}
const singular = (t: string) => (t.length > 3 && t.endsWith("s") ? t.slice(0, -1) : t);

/** How well an item's name fits a list line (0 = not at all). Numbers (design no.) and the size must agree. */
export function matchScore(lineName: string, itemText: string) {
  const a = tokens(lineName).map(singular);
  const b = new Set(tokens(itemText).map(singular));
  if (!a.length || !b.size) return 0;
  const sizeA = a.find((t) => SIZES.has(t));
  const sizeB = [...b].find((t) => SIZES.has(t));
  if (sizeA && sizeB && sizeA !== sizeB) return 0;
  const numsA = a.filter((t) => /\d/.test(t));
  if (numsA.length && !numsA.some((t) => b.has(t))) return 0;
  let score = 0;
  for (const t of a) {
    if (!b.has(t)) continue;
    score += /\d/.test(t) ? 5 : SIZES.has(t) ? 3 : 2;
  }
  if (sizeA && !sizeB) score -= 1;
  return Math.max(0, score);
}

/** The category a ready-made line belongs to, from its words (null = leave the item's category). */
export function guessCategory(name: string): string | null {
  const n = name.toLowerCase();
  if (/kurta|kurtha/.test(n)) return "Readymade - Kurta";
  if (/t[\s-]?shirt/.test(n)) return "Readymade - T-Shirt";
  if (/pyjama|pajama|payjama/.test(n)) return "Readymade - Pyjama";
  if (/night\s*wear|nighty|nightie/.test(n)) return "Readymade - Night Wear";
  if (/saree|sari\b/.test(n)) return "Saree";
  if (/unstitched|suit/.test(n)) return "Unstitched Suit";
  if (/pant|trouser|jeans/.test(n)) return "Readymade - Pant";
  return null;
}
