"use client";

import { useEffect, useState } from "react";
import { ERP_URL } from "@/lib/site";

/* How many fabrics are in stock right now, read live from the shop's ERP (the same list the fabric pages show:
   active fabrics with stock and a photo, by the metre or in pieces). Shows the fallback until the count arrives, or if the ERP cannot be reached. */
export function FabricCount({ fallback = 63 }: { fallback?: number }) {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${ERP_URL}/api/public/fabrics`)
      .then((r) => r.json())
      // metre cloth + cloth sold in whole pieces (sold-out ones are not counted)
      .then((j) => {
        const n = (Array.isArray(j.fabrics) ? j.fabrics.length : 0) + (Array.isArray(j.pieces) ? j.pieces.length : 0);
        if (live && j.ok && n > 0) setN(n);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return <>{n ?? fallback}</>;
}
