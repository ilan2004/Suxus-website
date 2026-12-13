import Link from "next/link";
import { Banknote, Landmark, Scale, TrendingUp } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { features } from "@/lib/db/features";
import { getSettings } from "@/lib/settings";
import { A, GROUP_LABEL, KIND_LABEL, PARTNER_CATEGORIES, type AccountKind } from "@/lib/accounting/chart";
import { accountBalances, getAccountMap, profitAndLoss } from "@/lib/accounting/ledger";
import { PageHeader } from "@/components/app/page-header";
import { StatCard } from "@/components/app/stat-card";
import { Badge } from "@/components/ui/badge";
import { rupees, today } from "@/lib/utils";
import { BooksNav, fyStart, ledgerHref } from "./books-nav";
import { AccountButton, AsOfPicker, MapEditor } from "./books-client";

export const metadata = { title: "Chart of Accounts" };

const KINDS: AccountKind[] = ["asset", "liability", "equity", "income", "expense"];

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  await requireUser({ can: "money" });
  const sp = await searchParams;
  const to = sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to) ? sp.to : today();
  const [accounts, map, settings, ready] = await Promise.all([accountBalances(to), getAccountMap(), getSettings(), features().then((f) => f.accounting)]);
  const pl = await profitAndLoss(fyStart(to), to);
  const bal = (code: string) => accounts.find((a) => a.code === code)?.balance ?? 0;
  const options = accounts.filter((a) => a.active !== false).map(({ code, name, kind, group }) => ({ code, name, kind, group }));

  return (
    <>
      <PageHeader
        title="Accounts"
        ml="കണക്കുകൾ"
        description="Double-entry books worked out from the bills, orders, payments, purchases, wages and the cash book — nothing extra to type for daily work."
        actions={<AccountButton ready={ready} />}
      />
      <BooksNav active="/accounts" />
      {!ready && (
        <p className="mb-4 rounded-lg border border-warning/40 bg-warning/10 px-4 py-2 text-sm">
          The books work already. To add your own accounts and journal entries, the database needs migration <code>0044_accounting_banking</code> (it runs on the next deploy).
        </p>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Cash in hand" ml="കയ്യിലുള്ള പണം" value={rupees(bal(A.cash))} icon={Banknote} href={ledgerHref(A.cash)} />
        <StatCard label="Bank / UPI" ml="ബാങ്ക്" value={rupees(bal(A.bank))} icon={Landmark} href={ledgerHref(A.bank)} />
        <StatCard
          label="Net profit this FY"
          ml="ഈ വർഷത്തെ ലാഭം"
          value={rupees(pl.netProfit)}
          tone={pl.netProfit >= 0 ? "success" : "destructive"}
          icon={TrendingUp}
          href={`/accounts/profit-loss?from=${fyStart(to)}&to=${to}`}
        />
        <StatCard
          label="To collect − to pay"
          ml="കിട്ടാനുള്ളത് − കൊടുക്കാനുള്ളത്"
          value={rupees(bal(A.debtorsCustomers) + bal(A.debtorsInstitutions) - bal(A.creditors) - bal(A.wagesPayable) - bal(A.incentivePayable))}
          icon={Scale}
          href={`/accounts/balance-sheet?to=${to}`}
        />
      </div>

      <div className="no-print mb-4">
        <AsOfPicker to={to} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        {KINDS.map((kind) => {
          const list = accounts.filter((a) => a.kind === kind);
          return (
            <section key={kind} className="overflow-hidden rounded-xl border bg-card">
              <h2 className="border-b bg-muted/40 px-4 py-2.5 font-display text-sm font-semibold tracking-wide uppercase">{KIND_LABEL[kind]}</h2>
              <ul className="divide-y">
                {list.map((a) => (
                  <li key={a.code} className="flex items-center gap-3 px-4 py-1.5 text-sm">
                    <span className="w-14 shrink-0 font-mono text-xs text-muted-foreground">{a.code.includes(":") ? "" : a.code}</span>
                    <span className="min-w-0 flex-1">
                      <Link href={ledgerHref(a.code)} className="hover:underline">
                        {a.name}
                      </Link>
                      {a.ml && <span className="ml ml-2">{a.ml}</span>}
                      <span className="ml-2 text-xs text-muted-foreground">{GROUP_LABEL[a.group]}</span>
                      {!a.system && <Badge variant="info" className="ml-2">added</Badge>}
                      {a.active === false && <Badge variant="secondary" className="ml-2">inactive</Badge>}
                    </span>
                    <span className={a.balance < 0 ? "tabular-nums text-destructive" : "tabular-nums"}>{a.balance ? rupees(a.balance) : <span className="text-muted-foreground">—</span>}</span>
                    <span className="w-8">{!a.system && <AccountButton account={a} ready={ready} />}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Balances as on {to.split("-").reverse().join("-")}, in each account&apos;s normal direction (a negative figure is the opposite side, e.g. a customer who paid more than
        billed). Closing stock comes from Fabric Stock; the profit &amp; loss account is the profit to date.
      </p>

      <section className="mt-6 rounded-xl border bg-card p-4">
        <h2 className="font-display text-lg font-semibold">
          Which account each category goes to <span className="ml text-sm">മാപ്പിംഗ്</span>
        </h2>
        <p className="mb-4 text-sm text-muted-foreground">
          Manual cash-book entries, setup expenses and opening stock are posted by their category. The suggestions are on the right — change one only if it belongs
          elsewhere (e.g. “Renovation” as an expense instead of an asset). Capital Introduced and Owner Withdrawal always go to the partner&apos;s own account.
        </p>
        <MapEditor
          accounts={options}
          map={map}
          cashCategories={settings.lists.cashCategory.filter((c) => !PARTNER_CATEGORIES.includes(c))}
          setupCategories={settings.lists.setupCategory}
          assetTypes={settings.lists.assetType}
        />
      </section>
    </>
  );
}
