import { Badge } from "@/components/ui/badge";

const MAP: Record<string, "secondary" | "info" | "violet" | "gold" | "success" | "destructive" | "warning"> = {
  Booked: "secondary",
  Cut: "info",
  Stitching: "violet",
  Ready: "gold",
  Delivered: "success",
  Cancelled: "destructive",
  Express: "warning",
  // Corporate orders
  Measuring: "secondary",
  Measured: "secondary",
  Cutting: "info",
  Stitched: "violet",
  "Part Ready": "gold",
  "All Ready": "gold",
  "Part Delivered": "info",
  Collected: "success",
  Billed: "warning",
  Paid: "success",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={MAP[status] ?? "outline"}>{status}</Badge>;
}
