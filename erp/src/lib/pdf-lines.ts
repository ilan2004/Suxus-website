import "server-only";
import { getDocumentProxy } from "unpdf";

/**
 * The text lines of a PDF that has text in it (a generated price list / bill — not a scanned photo), top to bottom,
 * each line's pieces left to right.
 */
export async function pdfLines(data: Uint8Array, maxPages = 20): Promise<string[]> {
  const pdf = await getDocumentProxy(data);
  const lines: string[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
    const page = await pdf.getPage(n);
    const tc = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of tc.items as { str?: string; transform?: number[] }[]) {
      if (!it.str?.trim() || !it.transform) continue;
      const y = Math.round(it.transform[5]);
      const key = [...rows.keys()].find((k) => Math.abs(k - y) <= 2) ?? y;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push({ x: it.transform[4], s: it.str });
    }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) lines.push(rows.get(y)!.sort((a, b) => a.x - b.x).map((p) => p.s).join(" ").replace(/\s+/g, " ").trim());
  }
  return lines.filter(Boolean);
}
