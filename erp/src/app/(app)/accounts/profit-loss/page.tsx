import { requireUser } from "@/lib/auth";
import { profitAndLoss, type PLLine } from "@/lib/accounting/ledger";
import { capitalAccount } from "@/lib/reports";
import { PageHeader } from "@/components/app/page-header";
import { PeriodPicker } from "@/components/app/period-picker";
import { periodWithOpening } from "@/lib/opening";
import { fmtDate, rupees, today } from "@/lib/utils";
import { PrintButton } from "../../reports/print-button";
import { BooksNav, Line, Section, fyStart, ledgerHref } from "../books-nav";

export const metadata = { title: "Profit & Loss" };

export default async function ProfitLossPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  await requireUser({ can: "money" });
  const sp = await searchParams;
  const period = await periodWithOpening(sp);
  // Default: this financial year to date
  const from = sp.from ? period.from : (period.opening ?? fyStart(sp.to ? period.to : today()));
  const to = sp.to ? period.to : today();
  const pl = await profitAndLoss(from, to);
  const shares = (await capitalAccount()).filter((c) => c.share > 0);
  const lines = (ls: PLLine[]) =>
    ls.map((l) => <Line key={l.account.code} label={l.account.name} ml={l.account.ml} value={rupees(l.amount)} href={ledgerHref(l.account.code, from, to)} />);
  const directTotal = pl.openingStock + pl.totals.direct;
  const salesSide = pl.totals.sales + pl.closingStock;

  return (
    <div className="print:text-[11px]">
      <PageHeader
        title="Profit & Loss Account"
        ml="ലാഭ-നഷ്ട കണക്ക്"
        description={`${fmtDate(from)} → ${fmtDate(to)} · Trading account (gross profit), then the running expenses (net profit).`}
        actions={<PrintButton />}
      />
      <BooksNav active="/accounts/profit-loss" />
      <div className="no-print mb-4">
        <PeriodPicker from={from} to={to} opening={period.opening} />
      </div>

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Big label="Sales" ml="വിൽപ്പന" value={pl.totals.sales} />
        <Big label="Gross profit" ml="മൊത്ത ലാഭം" value={pl.grossProfit} sub={pl.totals.sales ? `${((pl.grossProfit / pl.totals.sales) * 100).toFixed(1)}% of sales` : undefined} />
        <Big label={pl.netProfit >= 0 ? "Net profit" : "Net loss"} ml={pl.netProfit >= 0 ? "അറ്റ ലാഭം" : "അറ്റ നഷ്ടം"} value={pl.netProfit} strong />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Trading account — income" ml="വരവ്">
          {lines(pl.sales)}
          <Line label="Closing stock (fabric)" ml="നീക്കിയിരിപ്പ് സ്റ്റോക്ക്" value={rupees(pl.closingStock)} note={`on ${fmtDate(to)}`} href="/fabrics" />
          <Line label="Total" value={rupees(salesSide)} total />
        </Section>
        <Section title="Trading account — cost" ml="ചെലവ്">
          <Line label="Opening stock (fabric)" ml="പ്രാരംഭ സ്റ്റോക്ക്" value={rupees(pl.openingStock)} note={`on ${fmtDate(from)}`} />
          {lines(pl.direct)}
          <Line label="Total" value={rupees(directTotal)} total />
        </Section>
      </div>

      <div className="my-5 flex items-baseline justify-between rounded-xl border bg-card px-4 py-3">
        <span className="font-display font-semibold">
          {pl.grossProfit >= 0 ? "Gross profit" : "Gross loss"} <span className="ml">മൊത്ത ലാഭം</span>
          <span className="ml-2 text-xs font-normal text-muted-foreground">sales + closing stock − opening stock − direct costs</span>
        </span>
        <span className={`font-display text-xl font-semibold tabular-nums ${pl.grossProfit < 0 ? "text-destructive" : ""}`}>{rupees(pl.grossProfit)}</span>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Running expenses" ml="നടത്തിപ്പ് ചെലവ്">
          {pl.indirect.length ? lines(pl.indirect) : <Line label="None in this period" value="" muted />}
          <Line label="Total" value={rupees(pl.totals.indirect)} total />
        </Section>
        <Section title="Other income" ml="മറ്റ് വരവ്">
          {pl.otherIncome.length ? lines(pl.otherIncome) : <Line label="None in this period" value="" muted />}
          <Line label="Total" value={rupees(pl.totals.otherIncome)} total />
        </Section>
      </div>

      <div className={`my-5 flex items-baseline justify-between rounded-xl border-2 px-4 py-4 ${pl.netProfit >= 0 ? "border-success/50 bg-success/5" : "border-destructive/50 bg-destructive/5"}`}>
        <span className="font-display text-lg font-semibold">
          {pl.netProfit >= 0 ? "Net profit" : "Net loss"} <span className="ml">{pl.netProfit >= 0 ? "അറ്റ ലാഭം" : "അറ്റ നഷ്ടം"}</span>
          <span className="ml-2 text-xs font-normal text-muted-foreground">gross profit + other income − running expenses</span>
        </span>
        <span className={`font-display text-2xl font-semibold tabular-nums ${pl.netProfit < 0 ? "text-destructive" : "text-success"}`}>{rupees(pl.netProfit)}</span>
      </div>

      {shares.length > 1 && (
        <Section title="If shared in the capital ratio" ml="പാർട്ണർ വിഹിതം">
          {shares.map((s) => (
            <Line key={s.name} label={s.name} note={`${(s.share * 100).toFixed(1)}% of capital`} value={rupees(pl.netProfit * s.share)} href="/capital" />
          ))}
        </Section>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        Income is counted on the bill / order date (as on the Summary page); discounts are shown as an expense. Purchases are an expense when the bill is entered, and the
        fabric still in stock (Fabric Stock, balance × cost per metre, active fabrics) is brought back as closing stock. Setup spending on renovation, furniture and machines
        is an asset, not an expense — see the Balance Sheet; change that under Accounts → mapping.
      </p>
    </div>
  );
}

function Big({ label, ml, value, sub, strong }: { label: string; ml: string; value: number; sub?: string; strong?: boolean }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">
        {label} <span className="ml">{ml}</span>
      </p>
      <p className={`mt-1 font-display text-2xl font-semibold tabular-nums ${value < 0 ? "text-destructive" : strong ? "text-success" : ""}`}>{rupees(value)}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}
