"use client";

import { useEffect, useState } from "react";
import { ERP_URL } from "@/lib/site";

/* How many fabrics are in stock right now, read live from the shop's ERP (the same list the fabric pages show:
   active fabrics with stock and a photo). Shows the fallback until the count arrives, or if the ERP cannot be reached. */
export function FabricCount({ fallback = 63 }: { fallback?: number }) {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${ERP_URL}/api/public/fabrics`)
      .then((r) => r.json())
      .then((j) => live && j.ok && Array.isArray(j.fabrics) && j.fabrics.length > 0 && setN(j.fabrics.length))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return <>{n ?? fallback}</>;
}
