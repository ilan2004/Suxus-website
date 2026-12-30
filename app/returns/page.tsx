import type { Metadata } from "next";
import { PolicyPage, PolicyPart, PolicyWhatsApp } from "@/components/Policy";
import { DAMAGE_HOURS, REFUND_DAYS, RETURN_DAYS, RETURN_MIN } from "@/lib/policy";

export const metadata: Metadata = {
  title: "Returns & Refund",
  description: "What SUXUS takes back, what it does not, and how the refund is paid.",
  alternates: { canonical: "/returns/" },
};

export default function Returns() {
  return (
    <PolicyPage
      href="/returns/"
      title="Returns & refund"
      ml="തുണി ഇഷ്ടപ്പെട്ടില്ലെങ്കിൽ തിരിച്ചയക്കാം. നിങ്ങളുടെ അളവിൽ തയ്ച്ച വസ്ത്രം തിരിച്ചെടുക്കില്ല."
      lead="You can send back fabric you do not like. Clothes stitched to your own measurements cannot be returned, but we will put right anything we got wrong."
    >
      <PolicyPart title="At a glance">
        <table className="policy-table" data-testid="returns">
          <thead>
            <tr>
              <th scope="col">What you bought</th>
              <th scope="col">Can it come back?</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Shirt fabric, {RETURN_MIN.shirt} m or more</th>
              <td>Yes, within {RETURN_DAYS} days</td>
            </tr>
            <tr>
              <th scope="row">Trouser fabric, {RETURN_MIN.trouser} m or more</th>
              <td>Yes, within {RETURN_DAYS} days</td>
            </tr>
            <tr>
              <th scope="row">Shorter lengths (1 m, for example)</th>
              <td>No</td>
            </tr>
            <tr>
              <th scope="row">Ready-made in S, M, L sizes</th>
              <td>Yes, within {RETURN_DAYS} days, unworn</td>
            </tr>
            <tr>
              <th scope="row">Gift boxes</th>
              <td>Yes, within {RETURN_DAYS} days, unopened</td>
            </tr>
            <tr>
              <th scope="row">Stitched to your measurements</th>
              <td>No, but we correct our mistakes free</td>
            </tr>
            <tr>
              <th scope="row">Damaged, or not what you ordered</th>
              <td>Yes, any length: tell us within {DAMAGE_HOURS} hours</td>
            </tr>
          </tbody>
        </table>
      </PolicyPart>
      <PolicyPart title="If you change your mind">
        <ul>
          <li>Tell us within {RETURN_DAYS} days of receiving it.</li>
          <li>Send it back in one piece as it came: not washed, not cut and not stitched.</li>
          <li>Each length must be enough for one garment: {RETURN_MIN.shirt} m for shirt fabric, {RETURN_MIN.trouser} m for trouser fabric. We cannot use shorter pieces again.</li>
          <li>A gift box must come back unopened, with everything in it.</li>
          <li>Choose another fabric, or take a refund of the fabric price. You pay the courier for sending it back, and the first delivery charge is not refunded.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="Damaged or wrong fabric">
        <ul>
          <li>Send us photos on WhatsApp within {DAMAGE_HOURS} hours of receiving it, before washing or cutting.</li>
          <li>We send the right fabric. If it is out of stock, we refund everything you paid for it, delivery included.</li>
          <li>We pay the courier both ways.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="Clothes stitched to your measurements">
        <ul>
          <li>These are made for one person, so we cannot take them back or exchange them.</li>
          <li>If the garment does not match the measurements you gave us, or the stitching is faulty, we correct it free.</li>
          <li>If the measurements themselves need changing, WhatsApp us. We will tell you what can be altered and what it costs.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="How to return">
        <ol>
          <li>WhatsApp us your order number, a photo and the reason.</li>
          <li>We reply with the address and what to do next. Please do not send a parcel before that.</li>
          <li>We check the parcel when it arrives, then send the exchange or refund by UPI within {REFUND_DAYS} working days.</li>
        </ol>
        <PolicyWhatsApp text="I would like to return something. My order number is: " label="Start a return on WhatsApp" />
      </PolicyPart>
      <PolicyPart title="Cancelling an order">
        <p>You can cancel until we send the fabric, or until we cut the cloth for a stitched order. We refund what you paid in full.</p>
      </PolicyPart>
    </PolicyPage>
  );
}
