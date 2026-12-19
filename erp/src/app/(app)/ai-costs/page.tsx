import Link from "next/link";
import { sql } from "drizzle-orm";
import { Bot, ScanText, Shirt, Wallet } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { features } from "@/lib/db/features";
import { getSetting } from "@/lib/settings";
import { USD_TO_INR } from "@/lib/tryon";
import { PageHeader } from "@/components/app/page-header";
import { StatCard } from "@/components/app/stat-card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { rupees } from "@/lib/utils";

export const metadata = { title: "AI costs" };

type M = { month: string; n: number; ok: number; usd: number };

async function byMonth(q: ReturnType<typeof sql>): Promise<M[]> {
  const db = await getDb();
  const res = await db.execute(q);
  const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as Record<string, unknown>[];
  return rows.map((r) => ({ month: String(r.month), n: Number(r.n), ok: Number(r.ok), usd: Number(r.usd) }));
}

const inr = (usd: number) => Math.round(usd * USD_TO_INR * 100) / 100;
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

/** What the AI features cost (Gemini, one API key): bill reading and try-on, month by month. */
export default async function AiCostsPage() {
  await requireUser({ can: "money" });
  const f = await features();
  const ist = sql.raw(`to_char(created_at at time zone 'Asia/Kolkata', 'YYYY-MM')`);
  const since = sql.raw(`created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '11 months') at time zone 'Asia/Kolkata'`);
  const [bills, tryons, cap] = await Promise.all([
    byMonth(sql`select ${ist} as month, count(*) as n, count(*) filter (where ok) as ok, coalesce(sum(cost_usd), 0) as usd from bill_scans where ${since} group by 1`).catch(() => [] as M[]),
    f.tryon ? byMonth(sql`select ${ist} as month, count(*) as n, count(*) filter (where ok) as ok, coalesce(sum(cost_usd), 0) as usd from tryon_generations where ${since} group by 1`) : Promise.resolve([] as M[]),
    getSetting("tryon").then((t) => t.monthlyCapInr),
  ]);

  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(`${nowIst}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 7);
  });
  const get = (list: M[], m: string) => list.find((x) => x.month === m) ?? { month: m, n: 0, ok: 0, usd: 0 };
  const rows = months
    .map((m) => ({ m, b: get(bills, m), t: get(tryons, m) }))
    .map((r) => ({ ...r, total: inr(r.b.usd + r.t.usd) }));
  const cur = rows[0];
  const shown = rows.filter((r, i) => i === 0 || r.b.n || r.t.n);
  const sum = (k: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + k(r), 0);

  return (
    <>
      <PageHeader
        title="AI costs"
        ml="AI ചെലവ്"
        description={`Bill reading (Scan bill) and try-on use the same Gemini key. Worked out from what Google reports for each use, at $1 = ₹${USD_TO_INR}. Google's own bill is the final figure.`}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={`This month · ${monthName(cur.m)}`} ml="ഈ മാസം" value={rupees(cur.total, true)} sub="bill reading + try-on" icon={Wallet} tone="gold" />
        <StatCard label="Bill reading" ml="ബിൽ സ്കാൻ" value={rupees(inr(cur.b.usd), true)} sub={`${cur.b.n} bill(s)${cur.b.n - cur.b.ok ? ` · ${cur.b.n - cur.b.ok} not read` : ""}`} icon={ScanText} href="/purchases/scan" />
        <StatCard
          label="Try-on"
          ml="ട്രൈ-ഓൺ"
          value={rupees(inr(cur.t.usd), true)}
          sub={`${cur.t.ok} try-on(s)${cur.t.n - cur.t.ok ? ` · ${cur.t.n - cur.t.ok} failed` : ""} · limit ${rupees(cap)}`}
          icon={Shirt}
          tone={inr(cur.t.usd) >= cap ? "destructive" : undefined}
          href="/settings/tryon"
        />
        <StatCard label="Last 12 months" ml="12 മാസം" value={rupees(sum((r) => r.total), true)} sub={`${sum((r) => r.b.n)} bills · ${sum((r) => r.t.ok)} try-ons`} icon={Bot} />
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                Month <span className="ml">മാസം</span>
              </TableHead>
              <TableHead className="text-right">Bills read</TableHead>
              <TableHead className="text-right">Bill reading</TableHead>
              <TableHead className="text-right">Try-ons</TableHead>
              <TableHead className="text-right">Try-on</TableHead>
              <TableHead className="text-right">
                Total <span className="ml">ആകെ</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.m}>
                <TableCell className="font-medium">{monthName(r.m)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.b.n}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(inr(r.b.usd), true)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.t.ok}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(inr(r.t.usd), true)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{rupees(r.total, true)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Total</TableCell>
              <TableCell className="text-right tabular-nums">{sum((r) => r.b.n)}</TableCell>
              <TableCell className="text-right tabular-nums">{rupees(inr(sum((r) => r.b.usd)), true)}</TableCell>
              <TableCell className="text-right tabular-nums">{sum((r) => r.t.ok)}</TableCell>
              <TableCell className="text-right tabular-nums">{rupees(inr(sum((r) => r.t.usd)), true)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{rupees(sum((r) => r.total), true)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>

      <div className="mt-4 space-y-1 text-xs text-muted-foreground">
        <p>
          The real balance and Google&apos;s bill (with tax): Google AI Studio → Billing / Usage, in the Google account the key belongs to (aistudio.google.com), or
          Google Cloud console → Billing. Small differences come from the exchange rate and tax.
        </p>
        <p>
          The try-on monthly limit is in <Link href="/settings/tryon" className="underline">Settings → Try-on</Link>.
        </p>
      </div>
    </>
  );
}
