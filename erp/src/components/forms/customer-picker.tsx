"use client";

import * as React from "react";
import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchSelect } from "@/components/app/search-select";
import { CustomerDialog, type CustomerLite } from "./customer-dialog";

/** Pick an existing customer (search by name / phone / code) or add a new one inline. */
export function CustomerPicker({
  customers: initial,
  value,
  onChange,
  types,
  id,
  draft,
}: {
  customers: CustomerLite[];
  value: number | null | undefined;
  onChange: (c: CustomerLite | null) => void;
  types: string[];
  id?: string;
  /** Name / phone already typed on the page, to start a new customer with */
  draft?: { name?: string; phone?: string };
}) {
  const [list, setList] = React.useState(initial);
  const [creating, setCreating] = React.useState<{ name?: string; phone?: string } | null>(null);

  return (
    <>
      <div className="flex gap-2">
        <SearchSelect
          id={id}
          className="min-w-0 flex-1"
          options={list.map((c) => ({
            value: String(c.id),
            label: c.name,
            sub: [c.phone, c.place, c.people && `for ${c.people}`].filter(Boolean).join(" · "),
            keywords: [c.code, ...(c.people ? c.people.split(", ") : [])],
          }))}
          value={value ? String(value) : null}
          onChange={(v) => onChange(v ? (list.find((c) => String(c.id) === v) ?? null) : null)}
          placeholder="Search name, phone or code…"
          searchPlaceholder="Name / phone / C-0001"
          allowClear
          onCreate={(q) => setCreating(/^\+?\d[\d\s-]{5,}$/.test(q) ? { phone: q } : { name: q })}
          createLabel="New customer"
        />
        {!value && (
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            onClick={() => setCreating({ name: draft?.name?.trim() ?? "", phone: draft?.phone?.trim() ?? "" })}
          >
            <UserPlus /> New customer
          </Button>
        )}
      </div>
      <CustomerDialog
        open={!!creating}
        onOpenChange={(o) => !o && setCreating(null)}
        initial={creating ?? undefined}
        types={types}
        onSaved={(c) => {
          setList((l) => [...l, c].sort((a, b) => a.name.localeCompare(b.name)));
          onChange(c);
        }}
      />
    </>
  );
}
