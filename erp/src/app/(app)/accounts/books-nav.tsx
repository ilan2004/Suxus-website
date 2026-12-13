import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/accounts", en: "Chart of accounts", ml: "അക്കൗണ്ടുകൾ" },
  { href: "/accounts/journal", en: "Journal", ml: "ജേണൽ" },
  { href: "/accounts/ledger", en: "Ledger", ml: "ലെഡ്ജർ" },
  { href: "/accounts/trial-balance", en: "Trial balance", ml: "ട്രയൽ ബാലൻസ്" },
  { href: "/accounts/profit-loss", en: "Profit & Loss", ml: "ലാഭ-നഷ്ടം" },
  { href: "/accounts/balance-sheet", en: "Balance sheet", ml: "ബാലൻസ് ഷീറ്റ്" },
] as const;

/** Tabs across the top of every Accounts page. */
export function BooksNav({ active }: { active: (typeof TABS)[number]["href"] }) {
  return (
    <nav className="no-print mb-4 -mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cn(
            "shrink-0 rounded-lg border px-3 py-1.5 text-sm whitespace-nowrap transition-colors",
            active === t.href ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          {t.en}
        </Link>
      ))}
    </nav>
  );
}

/** A titled box of lines, as on the Summary page. */
export function Section({ title, ml, children, className }: { title: string; ml?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("overflow-hidden rounded-xl border bg-card break-inside-avoid", className)}>
      <h2 className="border-b bg-muted/40 px-4 py-2.5 font-display text-sm font-semibold tracking-wide uppercase">
        {title} {ml && <span className="ml normal-case">{ml}</span>}
      </h2>
      <dl className="divide-y">{children}</dl>
    </section>
  );
}

export function Line({
  label,
  ml,
  value,
  href,
  total,
  sub,
  note,
  muted,
}: {
  label: React.ReactNode;
  ml?: string;
  value: React.ReactNode;
  href?: string;
  total?: boolean;
  sub?: boolean;
  note?: string;
  muted?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-4 px-4 py-2 text-sm",
        total && "bg-muted/30 font-semibold",
        sub && "py-1 pl-8 text-xs text-muted-foreground",
        muted && "text-muted-foreground",
      )}
    >
      <dt className="min-w-0">
        {href ? (
          <Link href={href} className="hover:underline">
            {label}
          </Link>
        ) : (
          label
        )}
        {ml && <span className="ml ml-2">{ml}</span>}
        {note && <span className="ml-2 text-xs text-muted-foreground">({note})</span>}
      </dt>
      <dd className={cn("shrink-0 tabular-nums", total && "font-display text-base")}>{value}</dd>
    </div>
  );
}

export const ledgerHref = (code: string, from?: string, to?: string) =>
  `/accounts/ledger?account=${encodeURIComponent(code)}${from ? `&from=${from}` : ""}${to ? `&to=${to}` : ""}`;

/** Start of the Indian financial year (1 April) that a date falls in. */
export function fyStart(day: string) {
  const y = Number(day.slice(0, 4));
  return Number(day.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
}
