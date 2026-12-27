import { LiveFabrics } from "./LiveFabrics";
import { LINEN_COLLECTION } from "@/lib/site";

/* The "European Pure Linen" collection from the ERP (Fabric Stock → Collection), above the general fabric list. The menu's "Linen" jumps here. */
export function LinenCollection() {
  return (
    <section className="section paper" id="linen">
      <div className="wrap">
        <div className="sechead2">
          <h2>{LINEN_COLLECTION}</h2>
          <p className="muted">100% pure linen for shirts and trousers. By the metre, or stitched to your measure.</p>
        </div>
        <LiveFabrics collection={LINEN_COLLECTION} filters={false} />
      </div>
    </section>
  );
}
