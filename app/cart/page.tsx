import type { Metadata } from "next";
import { Cart } from "@/components/Cart";
import { PageHero } from "@/components/Site";

export const metadata: Metadata = {
  title: "Your cart — fabric sent by courier",
  description: "The fabrics you picked from the SUXUS showroom. Place the order; we confirm on WhatsApp, you pay by UPI, and we send it by courier.",
  alternates: { canonical: "/cart/" },
  robots: { index: false },
};

export default function CartPage() {
  return (
    <>
      <PageHero index="—" label="Cart" title="Your fabrics, sent to your door." ml="നിങ്ങൾ തിരഞ്ഞെടുത്ത തുണികൾ.">
        <p>Place the order below. We confirm on WhatsApp and send the UPI details; we pack and send it as soon as the payment comes.</p>
      </PageHero>
      <section className="section paper">
        <div className="wrap">
          <Cart />
        </div>
      </section>
    </>
  );
}
