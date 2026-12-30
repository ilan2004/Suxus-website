import type { Metadata } from "next";
import { PolicyPage, PolicyPart } from "@/components/Policy";
import { DeliveryRates, TrackOrder } from "@/components/ShippingHelp";

export const metadata: Metadata = {
  title: "Shipping & Order Tracking",
  description: "Courier charges, delivery days and how to track a SUXUS order.",
  alternates: { canonical: "/shipping/" },
};

export default function Shipping() {
  return (
    <PolicyPage
      href="/shipping/"
      title="Shipping"
      ml="ഇന്ത്യയിൽ എവിടെയും കൊറിയറിൽ അയച്ചുതരും."
      lead="We send fabric by courier anywhere in India once your payment is received."
    >
      <PolicyPart title="Charges and days">
        <DeliveryRates />
        <p>The days are counted from your payment. They are our usual times, not a guarantee: holidays, weather or the courier can add a day or two.</p>
      </PolicyPart>
      <PolicyPart title="Track your order" id="track">
        <p>Type your order number and we will reply on WhatsApp with where it is.</p>
        <TrackOrder />
      </PolicyPart>
      <PolicyPart title="Stitched orders">
        <p>Stitching takes extra time. We tell you the date and the courier charge on WhatsApp before we cut the cloth.</p>
      </PolicyPart>
      <PolicyPart title="Your address">
        <p>Please check your address, PIN code and phone number before ordering. If something is wrong, WhatsApp us quickly so that we can correct it before the parcel leaves.</p>
      </PolicyPart>
      <PolicyPart title="Collect from the shop">
        <p>You can also collect your order from our showroom. Tell us on WhatsApp when you order.</p>
      </PolicyPart>
    </PolicyPage>
  );
}
