"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { markReadyMessageSent } from "@/lib/actions/corporate";
import { readyMessage } from "@/lib/corporate";
import { formatPhone } from "@/lib/phone";
import { daysAgo, fmtDate, today, waLink } from "@/lib/utils";

type Row = {
  id: number;
  orderId: number;
  orderNo: string;
  companyName: string;
  staffName: string;
  phone: string | null;
  designation: string | null;
  item: string;
  qty: number;
  tagNo: string;
  readyOn: string | null;
  readyMessageAt: Date | null;
};

export function PendingList({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const send = (r: Row) => {
    const url = waLink(r.phone, readyMessage({ staffName: r.staffName, item: r.item, qty: r.qty, orderNo: r.orderNo }));
    if (!url) return toast.error(`No WhatsApp number for ${r.staffName}`);
    window.open(url, "_blank", "noopener");
    void markReadyMessageSent([r.id]).then(() => router.refresh());
  };
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Company · order</TableHead>
            <TableHead>Item</TableHead>
            <TableHead>Tag</TableHead>
            <TableHead>Ready since</TableHead>
            <TableHead className="text-right">Message</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                Nothing waiting — every ready uniform has been collected.
              </TableCell>
            </TableRow>
          )}
          {rows.map((r) => {
            const d = r.readyOn ? Math.round((Date.parse(today()) - Date.parse(r.readyOn)) / 86400000) : null;
            return (
              <TableRow key={r.id}>
                <TableCell>
                  <div className="font-medium">{r.staffName}</div>
                  <div className="text-xs text-muted-foreground">{[formatPhone(r.phone), r.designation].filter(Boolean).join(" · ")}</div>
                </TableCell>
                <TableCell>
                  <Link href={`/corporate/${r.orderId}`} className="hover:underline">
                    {r.companyName}
                  </Link>
                  <div className="text-xs text-muted-foreground">{r.orderNo}</div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {r.item} × {r.qty}
                </TableCell>
                <TableCell className="font-mono text-xs">{r.tagNo}</TableCell>
                <TableCell>
                  {fmtDate(r.readyOn)}
                  {d != null && d > 0 && <div className={`text-xs ${d >= 7 ? "text-destructive" : "text-muted-foreground"}`}>{daysAgo(r.readyOn)}</div>}
                </TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant={r.readyMessageAt ? "outline" : "default"} disabled={!r.phone} onClick={() => send(r)}>
                    <MessageCircle /> {r.readyMessageAt ? "Send again" : "Send ready message"}
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
