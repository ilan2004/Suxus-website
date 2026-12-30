import type { Metadata } from "next";
import { PolicyPage, PolicyPart } from "@/components/Policy";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What SUXUS keeps when you order or use the AI try-on, why, and how to have it deleted.",
  alternates: { canonical: "/privacy/" },
};

export default function Privacy() {
  return (
    <PolicyPage
      href="/privacy/"
      title="Privacy"
      ml="നിങ്ങളുടെ വിവരങ്ങൾ ഓർഡറിനു വേണ്ടി മാത്രം ഉപയോഗിക്കുന്നു."
      lead="We ask only for what we need to serve you, and we do not sell your details to anyone."
    >
      <PolicyPart title="When you order">
        <ul>
          <li>We keep your name, phone number, address and what you ordered. For stitching, we also keep your measurements.</li>
          <li>We use them to make, bill and send your order, and to contact you about it.</li>
          <li>The courier gets your name, address and phone number to deliver the parcel.</li>
          <li>You pay in your own UPI app. We never see your PIN, card or bank password.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="AI try-on photos">
        <ul>
          <li>Your photo is used only to make your try-on picture. An AI service from Google creates that picture for us.</li>
          <li>We delete your photo and the picture after 7 days.</li>
          <li>They are not shown to other customers unless you choose to show the picture on the screen in our shop.</li>
          <li>We keep the name and phone number you give for the try-on, so that we can help you with the fabric.</li>
          <li>Please use only your own photo, or one you have permission to use.</li>
        </ul>
      </PolicyPart>
      <PolicyPart title="In your browser">
        <p>Your cart is saved on your own phone or computer. The try-on uses one cookie to count free tries. We do not use advertising trackers on this website. The map on our contact page comes from Google.</p>
      </PolicyPart>
      <PolicyPart title="Your choice">
        <p>Ask us at any time to see, correct or delete your details. We may have to keep bills and accounts for as long as the law requires.</p>
      </PolicyPart>
    </PolicyPage>
  );
}
