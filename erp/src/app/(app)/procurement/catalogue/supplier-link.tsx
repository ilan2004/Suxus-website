"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { linkCatalogueSupplier } from "@/lib/actions/procurement";

/** Which supplier (from Suppliers) sends this catalogue — new requests from it carry that supplier. */
export function SupplierLink({ versionId, supplierId, suppliers }: { versionId: number; supplierId: number | null; suppliers: { id: number; name: string }[] }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  return (
    <select
      value={supplierId ?? ""}
      disabled={pending}
      onChange={(e) =>
        start(async () => {
          const r = await linkCatalogueSupplier({ versionId, supplierId: e.target.value ? Number(e.target.value) : null });
          if (!r.ok) return void toast.error(r.error);
          toast.success("Supplier linked");
          router.refresh();
        })
      }
      className="h-8 rounded-md border bg-background px-2 text-xs"
      data-testid={`link-${versionId}`}
    >
      <option value="">Link to a supplier…</option>
      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  );
}
