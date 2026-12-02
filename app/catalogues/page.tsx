import type { Metadata } from "next";
import { CatalogueGallery } from "@/components/CatalogueGallery";
import { PageHero, SectionHead, WhatsAppButton } from "@/components/Site";

export const metadata: Metadata = {
  title: "Fabric Catalogue — School Uniform, Shirting & Suiting",
  description:
    "Browse SUXUS's fabric catalogue: school uniform fabrics, uniform colours, shirting and suiting. Ask about any fabric on WhatsApp. Heritage Tailor, Pallikkal, Malappuram.",
  alternates: { canonical: "/catalogues/" },
};

const steps = [
  { t: "Pick a fabric", d: "Browse by category or range, or search the number printed on the swatch." },
  { t: "Ask on WhatsApp", d: "Tap “Ask about this fabric” — the reference number goes with your message." },
  { t: "We confirm & stitch", d: "We confirm the price and delivery time, then order the cloth and stitch it here." },
];

export default function Catalogues() {
  return (
    <>
      <PageHero index="05" label="Catalogues" title="Our fabric catalogue." ml="ഞങ്ങളുടെ തുണി കാറ്റലോഗ്.">
        <p>
          Hundreds of school uniform, shirting and suiting fabrics from the mills we work with. Find one you like and ask
          us about it — we order it in and stitch it in our own unit.
        </p>
      </PageHero>

      <section className="section paper" id="fabrics">
        <div className="wrap">
          <CatalogueGallery />
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <SectionHead num="01" label="How it works" title="From swatch to stitched." ml="തുണി മുതൽ തയ്ച്ചെടുക്കുന്നത് വരെ." />
          <ol className="cat-steps">
            {steps.map((s, i) => (
              <li key={s.t}>
                <span className="label">{String(i + 1).padStart(2, "0")}</span>
                <h3>{s.t}</h3>
                <p className="muted">{s.d}</p>
              </li>
            ))}
          </ol>
          <p className="mt-m muted">Ordering for a school, hospital or company? Send us your colours — we&apos;ll match them from the full range.</p>
          <div className="mt-s">
            <WhatsAppButton label="Ask about fabrics" />
          </div>
        </div>
      </section>
    </>
  );
}
