/* The shop's promises to online customers, in one place: the policy pages, the cart and the fabric details read these. */

/** days after delivery to tell us about a return */
export const RETURN_DAYS = 7;
/** hours after delivery to tell us about damaged or wrong cloth */
export const DAMAGE_HOURS = 48;
/** shortest length taken back: enough for one shirt / one trouser */
export const RETURN_MIN = { shirt: 1.6, trouser: 1.3 };
/** working days to refund by UPI once the parcel is back with us */
export const REFUND_DAYS = 5;

export const POLICY_UPDATED = "30 December 2026";

export const policies = [
  { href: "/returns/", label: "Returns & refund" },
  { href: "/shipping/", label: "Shipping" },
  { href: "/privacy/", label: "Privacy" },
  { href: "/terms/", label: "Terms" },
];
