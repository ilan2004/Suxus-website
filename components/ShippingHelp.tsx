"use client";

import { useEffect, useState } from "react";
import { DELIVERY_DAYS, type Delivery } from "@/lib/cart";
import { waLink } from "@/lib/site";
import { loadFabrics } from "./LiveFabrics";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Courier charges as set in the shop's ERP today, with the usual days. */
export function DeliveryRates() {
  const [d, setD] = useState<Delivery | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadFabrics()
      .then((j) => (j.ok && j.delivery ? setD(j.delivery) : setFailed(true)))
      .catch(() => setFailed(true));
  }, []);
  const cell = (n?: number) => (n === undefined ? (failed ? "Shown in the cart" : "…") : n > 0 ? inr(n) : "Free");
  const free = (n?: number) => (n === undefined ? (failed ? "Shown in the cart" : "…") : n > 0 ? `${inr(n)} or more` : "—");
  return (
    <table className="policy-table" data-testid="rates">
      <thead>
        <tr>
          <th scope="col">Where</th>
          <th scope="col">Charge</th>
          <th scope="col">Free on orders of</th>
          <th scope="col">Usually reaches in</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Kerala</th>
          <td>{cell(d?.kerala)}</td>
          <td>{free(d?.freeKerala)}</td>
          <td>{DELIVERY_DAYS.kerala} days</td>
        </tr>
        <tr>
          <th scope="row">Other states</th>
          <td>{cell(d?.other)}</td>
          <td>{free(d?.freeOther)}</td>
          <td>{DELIVERY_DAYS.other} days</td>
        </tr>
      </tbody>
    </table>
  );
}

/** Asks the shop on WhatsApp where an order is; we answer with the courier's tracking number. */
export function TrackOrder() {
  const [no, setNo] = useState("");
  return (
    <form
      className="track"
      onSubmit={(e) => {
        e.preventDefault();
        window.open(waLink(`SUXUS | Heritage Tailor — where is my order ${no.trim()}?`), "_blank", "noopener");
      }}
    >
      <label>
        Order number
        <input required value={no} onChange={(e) => setNo(e.target.value)} maxLength={30} placeholder="from your order message" />
      </label>
      <button type="submit" className="btn gold">
        Ask on WhatsApp
      </button>
    </form>
  );
}
