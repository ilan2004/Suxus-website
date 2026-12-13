"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Link2, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/app/field";
import { SearchSelect, type Option } from "@/components/app/search-select";
import { deleteJournal, saveAccount, saveAccountMap, saveJournal, type AccountInput, type JournalInput } from "@/lib/actions/accounting";
import {
  GROUPS_FOR,
  GROUP_LABEL,
  cashDirection,
  KIND_LABEL,
  SOURCE_LABEL,
  defaultAssetAccount,
  defaultCashAccount,
  defaultSetupAccount,
  type Account,
  type AccountKind,
  type AccountMap,
  type Source,
} from "@/lib/accounting/chart";
import { addDays, cn, fmtDate, monthStart, rupees, today } from "@/lib/utils";

export type AccountOption = Pick<Account, "code" | "name" | "kind" | "group">;
const toOptions = (accounts: AccountOption[]): Option[] =>
  accounts.map((a) => ({ value: a.code, label: `${a.code.includes(":") ? "" : `${a.code} · `}${a.name}`, sub: KIND_LABEL[a.kind], keywords: [a.code, a.name] }));

/* ───────────── Date controls (in the URL, so the server works out the numbers) ───────────── */

function fy(t: string) {
  const y = Number(t.slice(0, 4));
  return Number(t.slice(5, 7)) >= 4 ? y : y - 1;
}

/** "As on" date for the trial balance and balance sheet. */
export function AsOfPicker({ to }: { to: string }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const go = (d: string) => {
    const q = new URLSearchParams(sp.toString());
    q.set("to", d);
    router.push(`${path}?${q}`);
  };
  const t = today();
  const lastMonthEnd = addDays(monthStart(t), -1);
  const lastFyEnd = `${fy(t)}-03-31`;
  const presets: [string, string][] = [
    ["Today", t],
    ["End of last month", lastMonthEnd],
    ["31 March (last FY)", lastFyEnd],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      {presets.map(([label, d]) => (
        <Button key={label} size="sm" variant={to === d ? "default" : "outline"} onClick={() => go(d)}>
          {label}
        </Button>
      ))}
      <span className="text-sm text-muted-foreground">As on</span>
      <Input type="date" value={to} onChange={(e) => e.target.value && go(e.target.value)} className="h-8 w-40" />
    </div>
  );
}

/** Account chooser for the ledger page. */
export function AccountPicker({ accounts, value }: { accounts: AccountOption[]; value: string | null }) {
  const router = useRouter();
  const sp = useSearchParams();
  return (
    <SearchSelect
      options={toOptions(accounts)}
      value={value}
      onChange={(v) => {
        if (!v) return;
        const q = new URLSearchParams(sp.toString());
        q.set("account", v);
        router.push(`/accounts/ledger?${q}`);
      }}
      placeholder="Choose an account…"
      searchPlaceholder="Search accounts…"
      className="h-9 w-full sm:w-96"
    />
  );
}

/* ───────────── Journal (day book) ───────────── */

export type JournalEntryView = {
  key: string;
  date: string;
  ref: string;
  narration: string;
  source: Source;
  href: string | null;
  manualId?: number;
  lines: { account: string; debit: number; credit: number; note?: string | null }[];
};

export function JournalList({
  entries,
  names,
  accounts,
  canEdit,
  ready,
}: {
  entries: JournalEntryView[];
  names: Record<string, string>;
  accounts: AccountOption[];
  canEdit: boolean;
  ready: boolean;
}) {
  const router = useRouter();
  const [source, setSource] = React.useState<Source | "all">("all");
  const [q, setQ] = React.useState("");
  const [edit, setEdit] = React.useState<JournalInput | null>(null);
  const sources = React.useMemo(() => [...new Set(entries.map((e) => e.source))], [entries]);
  const visible = entries.filter(
    (e) =>
      (source === "all" || e.source === source) &&
      (!q || `${e.ref} ${e.narration} ${e.lines.map((l) => names[l.account] ?? l.account).join(" ")}`.toLowerCase().includes(q.toLowerCase())),
  );
  const total = visible.reduce((s, e) => s + e.lines.reduce((x, l) => x + l.debit, 0), 0);
  const blank = (): JournalInput => ({
    date: today(),
    narration: "",
    lines: [
      { account: "", debit: 0, credit: 0 },
      { account: "", debit: 0, credit: 0 },
    ],
  });

  return (
    <div className="grid gap-4">
      <div className="no-print flex flex-col flex-wrap gap-2 rounded-xl border bg-card p-3 md:flex-row md:items-center">
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant={source === "all" ? "default" : "outline"} onClick={() => setSource("all")}>
            All ({entries.length})
          </Button>
          {sources.map((s) => (
            <Button key={s} size="sm" variant={source === s ? "default" : "outline"} onClick={() => setSource(s)}>
              {SOURCE_LABEL[s]} ({entries.filter((e) => e.source === s).length})
            </Button>
          ))}
        </div>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-8 md:w-48" />
        {canEdit && (
          <Button
            className="md:ml-auto"
            onClick={() => (ready ? setEdit(blank()) : toast.error("Run the database migration (0044_accounting_banking) to add journal entries."))}
          >
            <Plus /> New journal entry
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">Voucher</th>
              <th className="px-3 py-2 font-medium">Particulars</th>
              <th className="px-3 py-2 text-right font-medium">Debit ₹</th>
              <th className="px-3 py-2 text-right font-medium">Credit ₹</th>
            </tr>
          </thead>
          {visible.length === 0 && (
            <tbody>
              <tr>
                <td colSpan={5} className="h-24 text-center text-muted-foreground">
                  No entries in this period.
                </td>
              </tr>
            </tbody>
          )}
          {[...visible].reverse().map((e) => (
            <tbody key={e.key} className="border-b last:border-0">
              <tr className="align-top">
                <td className="px-3 pt-2.5 whitespace-nowrap">{fmtDate(e.date)}</td>
                <td className="px-3 pt-2.5 whitespace-nowrap">
                  <div className="font-medium">{e.ref}</div>
                  <div className="text-xs text-muted-foreground">{SOURCE_LABEL[e.source]}</div>
                </td>
                <td className="px-3 pt-2.5" colSpan={3}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-muted-foreground italic">{e.narration}</span>
                    <span className="no-print flex shrink-0 items-center gap-1">
                      {e.href && (
                        <Link href={e.href} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" title="Open the record">
                          <Link2 className="size-3.5" /> Open
                        </Link>
                      )}
                      {e.manualId && canEdit && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Edit"
                            onClick={() => setEdit({ id: e.manualId, date: e.date, narration: e.narration, lines: e.lines.map((l) => ({ ...l })) })}
                          >
                            <Pencil className="text-muted-foreground" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Delete"
                            onClick={async () => {
                              if (!confirm(`Delete ${e.ref}?`)) return;
                              const res = await deleteJournal(e.manualId!);
                              if (!res.ok) return void toast.error(res.error);
                              toast.success("Deleted");
                              router.refresh();
                            }}
                          >
                            <Trash2 className="text-muted-foreground" />
                          </Button>
                        </>
                      )}
                    </span>
                  </div>
                </td>
              </tr>
              {e.lines.map((l, i) => (
                <tr key={i} className="text-sm">
                  <td colSpan={2} />
                  <td className={cn("px-3 py-0.5", l.credit && "pl-10")}>
                    <Link href={`/accounts/ledger?account=${encodeURIComponent(l.account)}`} className="hover:underline">
                      {l.credit ? "To " : ""}
                      {names[l.account] ?? l.account}
                    </Link>
                    {l.debit ? <span className="text-muted-foreground"> Dr</span> : null}
                    {l.note && <span className="ml-2 text-xs text-muted-foreground">{l.note}</span>}
                  </td>
                  <td className="px-3 py-0.5 text-right tabular-nums">{l.debit ? rupees(l.debit, true) : ""}</td>
                  <td className="px-3 py-0.5 text-right tabular-nums">{l.credit ? rupees(l.credit, true) : ""}</td>
                </tr>
              ))}
              <tr>
                <td colSpan={5} className="pb-2" />
              </tr>
            </tbody>
          ))}
          {visible.length > 0 && (
            <tfoot className="border-t bg-muted/30 font-semibold">
              <tr>
                <td colSpan={3} className="px-3 py-2">
                  {visible.length} entries
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{rupees(total, true)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{rupees(total, true)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <JournalDialog value={edit} accounts={accounts} onClose={() => setEdit(null)} onSaved={() => router.refresh()} />
    </div>
  );
}

const TEMPLATES: { label: string; narration: string; lines: [string, "debit" | "credit"][] }[] = [
  { label: "Cash deposited in bank", narration: "Cash deposited in bank", lines: [["1010", "debit"], ["1000", "credit"]] },
  { label: "Cash withdrawn from bank", narration: "Cash withdrawn from bank", lines: [["1000", "debit"], ["1010", "credit"]] },
  { label: "Depreciation", narration: "Depreciation for the year", lines: [["6300", "debit"], ["1599", "credit"]] },
  { label: "Opening bank balance", narration: "Opening bank balance", lines: [["1010", "debit"], ["3900", "credit"]] },
  { label: "Bad debt written off", narration: "Balance written off (not recoverable)", lines: [["6900", "debit"], ["1100", "credit"]] },
];

function JournalDialog({ value, accounts, onClose, onSaved }: { value: JournalInput | null; accounts: AccountOption[]; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = React.useState<JournalInput | null>(value);
  const [pending, start] = React.useTransition();
  React.useEffect(() => setV(value), [value]);
  if (!v) return <Dialog open={false} />;
  const options = toOptions(accounts);
  const n = (x: unknown) => Number(x) || 0;
  const dr = v.lines.reduce((s, l) => s + n(l.debit), 0);
  const cr = v.lines.reduce((s, l) => s + n(l.credit), 0);
  const diff = Math.round((dr - cr) * 100) / 100;
  const setLine = (i: number, patch: Partial<JournalInput["lines"][number]>) => setV({ ...v, lines: v.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const res = await saveJournal(v);
      if (!res.ok) return void toast.error(res.error);
      toast.success(`Saved ${res.data.entryNo}`);
      onSaved();
      onClose();
    });
  };

  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{v.id ? "Edit journal entry" : "New journal entry"}</DialogTitle>
          <DialogDescription>
            For what no bill or cash-book entry records: opening balances, depreciation, cash put into the bank, corrections. Sales, payments, purchases and
            wages post themselves.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          {!v.id && (
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATES.map((t) => (
                <Button
                  key={t.label}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setV({ ...v, narration: t.narration, lines: t.lines.map(([account, side]) => ({ account, debit: side === "debit" ? n(dr || cr) : 0, credit: side === "credit" ? n(dr || cr) : 0 })) })}
                >
                  {t.label}
                </Button>
              ))}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <Field label="Date" ml="തീയതി">
              <Input type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} required />
            </Field>
            <Field label="Narration" ml="വിവരണം" required>
              <Input value={v.narration} onChange={(e) => setV({ ...v, narration: e.target.value })} placeholder="e.g. Depreciation on machines for 2026-27" required />
            </Field>
          </div>

          <div className="grid gap-2">
            <div className="hidden grid-cols-[1fr_7rem_7rem_2rem] gap-2 text-xs font-medium text-muted-foreground sm:grid">
              <span>Account</span>
              <span className="text-right">Debit ₹</span>
              <span className="text-right">Credit ₹</span>
              <span />
            </div>
            {v.lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_2rem] gap-2 sm:grid-cols-[1fr_7rem_7rem_2rem]">
                <div className="col-span-3 sm:col-span-1">
                  <SearchSelect options={options} value={l.account || null} onChange={(a) => setLine(i, { account: a ?? "" })} placeholder="Account…" searchPlaceholder="Search accounts…" />
                </div>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  inputMode="decimal"
                  placeholder="Debit"
                  value={n(l.debit) || ""}
                  onChange={(e) => setLine(i, { debit: e.target.value === "" ? 0 : Number(e.target.value), credit: e.target.value ? 0 : l.credit })}
                  className="text-right tabular-nums"
                />
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  inputMode="decimal"
                  placeholder="Credit"
                  value={n(l.credit) || ""}
                  onChange={(e) => setLine(i, { credit: e.target.value === "" ? 0 : Number(e.target.value), debit: e.target.value ? 0 : l.debit })}
                  className="text-right tabular-nums"
                />
                <Button type="button" variant="ghost" size="icon" aria-label="Remove line" disabled={v.lines.length <= 2} onClick={() => setV({ ...v, lines: v.lines.filter((_, j) => j !== i) })}>
                  <X className="text-muted-foreground" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setV({ ...v, lines: [...v.lines, { account: "", debit: diff < 0 ? -diff : 0, credit: diff > 0 ? diff : 0 }] })}
              >
                <Plus /> Add line
              </Button>
              <span className="tabular-nums">
                Debit <strong>{rupees(dr, true)}</strong> · Credit <strong>{rupees(cr, true)}</strong>
                {diff !== 0 ? <span className="ml-2 text-destructive">Difference {rupees(Math.abs(diff), true)}</span> : dr > 0 ? <span className="ml-2 text-success">Balanced ✓</span> : null}
              </span>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || diff !== 0 || dr === 0}>
              {pending && <Loader2 className="animate-spin" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ───────────── Chart of accounts: add / edit an account ───────────── */

export function AccountButton({ account, ready }: { account?: AccountOption & { active?: boolean }; ready: boolean }) {
  const router = useRouter();
  const [v, setV] = React.useState<AccountInput | null>(null);
  const [pending, start] = React.useTransition();
  const open = () => {
    if (!ready) return void toast.error("Run the database migration (0044_accounting_banking) to add accounts.");
    setV(account ? { existing: account.code, code: account.code, name: account.name, kind: account.kind, group: account.group, active: account.active !== false } : { name: "", kind: "expense", group: "indirect", code: "", active: true });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!v) return;
    start(async () => {
      const res = await saveAccount(v);
      if (!res.ok) return void toast.error(res.error);
      toast.success(account ? "Saved" : `Added account ${res.data.code}`);
      setV(null);
      router.refresh();
    });
  };
  return (
    <>
      {account ? (
        <Button variant="ghost" size="icon-sm" aria-label="Edit account" onClick={open}>
          <Pencil className="text-muted-foreground" />
        </Button>
      ) : (
        <Button onClick={open}>
          <Plus /> Add account
        </Button>
      )}
      <Dialog open={!!v} onOpenChange={(o) => !o && setV(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{account ? `Edit ${account.code}` : "Add an account"}</DialogTitle>
            <DialogDescription>E.g. Telephone & internet, Bank loan, Sewing-machine repairs, Interest received.</DialogDescription>
          </DialogHeader>
          {v && (
            <form onSubmit={submit} className="grid gap-4">
              <Field label="Account name" ml="പേര്" required>
                <Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} autoFocus required />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Type" ml="തരം">
                  <SearchSelect
                    options={(Object.keys(KIND_LABEL) as AccountKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] }))}
                    value={v.kind}
                    onChange={(k) => k && setV({ ...v, kind: k as AccountKind, group: GROUPS_FOR[k as AccountKind][GROUPS_FOR[k as AccountKind].length - 1] })}
                  />
                </Field>
                <Field label="Shown under" ml="വിഭാഗം">
                  <SearchSelect options={GROUPS_FOR[v.kind].map((g) => ({ value: g, label: GROUP_LABEL[g] }))} value={v.group} onChange={(g) => g && setV({ ...v, group: g })} />
                </Field>
                <Field label="Code" hint={account ? undefined : "Leave empty for the next free number"}>
                  <Input value={v.code ?? ""} onChange={(e) => setV({ ...v, code: e.target.value })} disabled={!!account} placeholder="auto" />
                </Field>
                {account && (
                  <Field label="Active" hint="Inactive accounts are not offered in new entries">
                    <Switch checked={v.active !== false} onCheckedChange={(c) => setV({ ...v, active: c })} />
                  </Field>
                )}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setV(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending && <Loader2 className="animate-spin" />} Save
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/* ───────────── Which account each category goes to ───────────── */

export function MapEditor({
  accounts,
  map,
  cashCategories,
  setupCategories,
  assetTypes,
}: {
  accounts: AccountOption[];
  map: AccountMap;
  cashCategories: string[];
  setupCategories: string[];
  assetTypes: string[];
}) {
  const router = useRouter();
  const [m, setM] = React.useState<AccountMap>(map);
  const [pending, start] = React.useTransition();
  const options = toOptions(accounts);
  const name = (code: string) => accounts.find((a) => a.code === code)?.name ?? code;
  const dirty = JSON.stringify(m) !== JSON.stringify(map);

  const group = (title: string, part: keyof AccountMap, items: string[], fallback: (item: string) => string) => (
    <div className="grid gap-1.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <div className="divide-y rounded-lg border">
        {items.map((item) => {
          const chosen = m[part][item];
          return (
            <div key={item} className="grid items-center gap-2 px-3 py-1.5 sm:grid-cols-[1fr_20rem]">
              <span className="text-sm">
                {item}
                {chosen && <Badge variant="gold" className="ml-2">changed</Badge>}
              </span>
              <SearchSelect
                options={options}
                value={chosen ?? fallback(item)}
                onChange={(code) => {
                  const next = { ...m[part] };
                  if (!code || code === fallback(item)) delete next[item];
                  else next[item] = code;
                  setM({ ...m, [part]: next });
                }}
                className="h-8"
                placeholder={name(fallback(item))}
              />
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="grid gap-5">
      {group("Cash-book categories (manual entries)", "cash", cashCategories, (c) => defaultCashAccount(c, cashDirection(c)))}
      {group("Setup expense categories", "setup", setupCategories, defaultSetupAccount)}
      {group("Opening stock — asset types", "asset", assetTypes, defaultAssetAccount)}
      <div className="flex justify-end gap-2">
        {dirty && (
          <Button variant="outline" onClick={() => setM(map)}>
            Undo changes
          </Button>
        )}
        <Button
          disabled={!dirty || pending}
          onClick={() =>
            start(async () => {
              const res = await saveAccountMap(m);
              if (!res.ok) return void toast.error(res.error);
              toast.success("Saved — the books are worked out again with these accounts");
              router.refresh();
            })
          }
        >
          {pending && <Loader2 className="animate-spin" />} Save mapping
        </Button>
      </div>
    </div>
  );
}
