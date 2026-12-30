import type { Metadata } from "next";
import Link from "next/link";
import { PolicyPage, PolicyPart } from "@/components/Policy";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "The simple terms for buying fabric and stitching from SUXUS online.",
  alternates: { canonical: "/terms/" },
};

export default function Terms() {
  return (
    <PolicyPage
      href="/terms/"
      title="Terms"
      ml="ഓർഡർ ചെയ്യുന്നതിന് മുമ്പ് അറിയേണ്ട കാര്യങ്ങൾ."
      lead="The simple terms for buying fabric and stitching from us online."
    >
      <PolicyPart title="Orders and prices">
        <ul>
          <li>Prices are in Indian rupees. The total, with delivery, is shown before you place a fabric order.</li>
          <li>For stitched orders, we confirm the full price with you before we cut the cloth.</li>
          <li>We send fabric after your payment is received. An order that is not paid for may be cancelled.</li>
          <li>If a fabric runs out or a price was shown wrongly, we tell you. You can choose another fabric or get a full refund.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="Colours and pictures">
        <p>Photos are of the real fabric, but colours can look a little different on each screen. The AI try-on is a preview to help you choose. The real fit and shade can differ.</p>
      </PolicyPart>
      <PolicyPart title="Measurements">
        <p>We stitch to the measurements you give us, so please check them carefully. If you are unsure, WhatsApp us before ordering or visit the shop to be measured.</p>
      </PolicyPart>
      <PolicyPart title="Returns">
        <p>
          See <Link href="/returns/">Returns &amp; refund</Link> for what can come back and how.
        </p>
      </PolicyPart>
      <PolicyPart title="Law">
        <p>These terms follow the laws of India. Your rights as a consumer are not reduced by anything written here.</p>
      </PolicyPart>
    </PolicyPage>
  );
}
