"use client";

/*
 * The fabric cart, kept in this browser (localStorage) until the order is placed. Only codes and quantities are
 * stored: prices, stock and delivery always come fresh from the shop's ERP, and the ERP checks them again on order.
 */
export type CartLine = { code: string; qty: number };

const KEY = "suxus-cart-v1";
const EVENT = "suxus-cart";

export function readCart(): CartLine[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.code === "string" && Number(x.qty) > 0).map((x) => ({ code: x.code, qty: Number(x.qty) })) : [];
  } catch {
    return [];
  }
}

export function writeCart(lines: CartLine[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(lines));
  } catch {
    /* private window — the cart lives for this page only */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Adds the quantity to a fabric already in the cart (never above what is in stock). False = all of it was in the cart already. */
export function addToCart(code: string, qty: number, max: number): boolean {
  const lines = readCart();
  const cur = lines.find((l) => l.code === code);
  const next = Math.min(max, Math.round(((cur?.qty ?? 0) + qty) * 10) / 10);
  writeCart(cur ? lines.map((l) => (l.code === code ? { ...l, qty: next } : l)) : [...lines, { code, qty: Math.min(qty, max) }]);
  return next > (cur?.qty ?? 0);
}

export function onCartChange(fn: () => void) {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", fn);
  };
}

/** Delivery as the ERP charges it: Kerala = PIN 67xxxx–69xxxx; free at or above the limit (0 = never free). */
export type Delivery = { kerala: number; other: number; freeKerala: number; freeOther: number };
export function deliveryFor(pin: string, subtotal: number, d: Delivery) {
  const kerala = /^6[7-9]\d{4}$/.test(pin.trim());
  const free = kerala ? d.freeKerala : d.freeOther;
  const charge = free > 0 && subtotal >= free ? 0 : kerala ? d.kerala : d.other;
  return { kerala, charge, free };
}
