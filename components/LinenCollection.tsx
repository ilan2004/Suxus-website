import { LiveFabrics } from "./LiveFabrics";
import { LINEN_COLLECTION } from "@/lib/site";

/* The "European Pure Linen" collection from the ERP (Fabric Stock → Collection), above the general fabric list. The menu's "Linen" jumps here. */
export function LinenCollection() {
  return (
    <section className="section paper" id="linen">
      <div className="wrap">
        <div className="sechead2">
          <h2>{LINEN_COLLECTION}</h2>
          <p className="muted">100% pure linen, 60 × 60 lea. Plain shirting shades, by the metre or stitched to measure.</p>
        </div>
        <LiveFabrics
          collection={LINEN_COLLECTION}
          filters={false}
          about="European Pure Linen – 60 × 60 Lea, Plain Shirting. 100% pure linen in a fine 60 lea yarn, both warp and weft. Light, breathable and comfortable in Kerala's heat, and softer with every wash. Ideal for shirts and kurtas. Natural creasing is a mark of real linen. Sold by the metre, or stitched to your measure at SUXUS."
        />
      </div>
    </section>
  );
}
