/**
 * Website fabric shop (suxus.shop cart): delivery charges and who the bills are entered by.
 * Kerala = PIN codes 67xxxx–69xxxx. Charges and free-delivery limits are in Settings → Shop & bills.
 */
export const WEB_SELLER = "Website";

export const isKeralaPin = (pin: string) => /^6[7-9]\d{4}$/.test(pin.trim());

type DeliverySettings = { deliveryKerala?: number; deliveryOther?: number; freeKerala?: number; freeOther?: number };

export function deliveryFor(pin: string, subtotal: number, s: DeliverySettings) {
  const kerala = isKeralaPin(pin);
  const charge = Number(kerala ? (s.deliveryKerala ?? 60) : (s.deliveryOther ?? 100)) || 0;
  const free = Number(kerala ? (s.freeKerala ?? 999) : (s.freeOther ?? 1499)) || 0;
  const isFree = free > 0 && subtotal >= free;
  return { kerala, charge: isFree ? 0 : charge, free, label: `${kerala ? "Kerala" : "outside Kerala"}${isFree ? " (free)" : ""}` };
}

/** The UPI pay link (opens GPay / PhonePe / Paytm with the amount and the bill number filled in). */
export const upiLink = (upiId: string, payee: string, amount: number, billNo: string) =>
  `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payee)}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(billNo)}`;

/** Put in the bill's remarks when the customer taps "I have paid" (the owner checks the UPI app, then marks it Paid). */
export const SAYS_PAID = "Customer says paid";
