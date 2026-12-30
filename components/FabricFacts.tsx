"use client";

import { reachesBy, type Delivery } from "@/lib/cart";
import { cutOf, oneLength, widthOf, type Lengths } from "@/lib/length";
import { waLink } from "@/lib/site";
import { Price, type Fabric } from "./LiveFabrics";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const isBox = (f: Fabric) => f.unit === "piece" && !f.pieceMtr;

/** How to wash it, by what it is made of; a blend or an unknown cloth gets the gentle advice that suits all. */
function careOf(f: Fabric): string[] {
  const t = `${f.composition ?? ""} ${f.name}`.toLowerCase();
  const blend = /lycra|poly|viscose|rayon|satin|blend|mixed|bamboo/.test(t);
  if (!blend && /linen/.test(t))
    return ["Wash gently in cold water with a mild detergent", "Do not bleach or wring hard", "Dry in the shade", "Iron while slightly damp — light creases are natural in linen"];
  if (!blend && /cotton/.test(t))
    return ["Wash in cold water; dark colours separately the first few times", "Do not bleach", "Dry in the shade", "Iron on medium to high heat"];
  return ["Wash gently in cold water with a mild detergent", "Do not bleach", "Dry in the shade", "Iron on low heat, inside out"];
}

/** Specifications, care and shipping, each opened with a tap. */
export function FabricFacts({ f, lengths, delivery }: { f: Fabric; lengths: Lengths; delivery: Delivery | null }) {
  const one = oneLength(f, lengths);
  const width = widthOf(f);
  const specs: [string, string | null | undefined][] = [
    ["Fabric code", f.code],
    ["Made of", isBox(f) ? null : f.composition],
    ["Yarn", f.lea && `${f.lea} lea`],
    ["Width", width ? `${width} inches` : null],
    ["Pattern", f.pattern],
    ["Colour", f.colour],
    ["Best for", isBox(f) ? null : f.kind === "Suiting" ? "Trousers and suiting" : "Shirts and kurtas"],
    ["One piece", f.pieceMtr ? `${f.pieceMtr} m` : null],
    // the usual lengths are for our usual width
    ["Cloth needed", one && width && width >= 54 ? `About ${one} m for one ${cutOf(f)}` : null],
  ];
  const free = (from: number) => (from > 0 ? `, free from ${inr(from)}` : "");
  return (
    <div className="fab-facts" data-testid="facts">
      <details>
        <summary>Specifications</summary>
        <dl>
          {specs.map(([k, v]) =>
            v ? (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ) : null,
          )}
        </dl>
      </details>
      {!isBox(f) && (
        <details>
          <summary>Care</summary>
          <ul>
            {careOf(f).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>Shipping</summary>
        <ul>
          {delivery && (
            <>
              <li>
                Kerala: {inr(delivery.kerala)}
                {free(delivery.freeKerala)}
              </li>
              <li>
                Other states: {inr(delivery.other)}
                {free(delivery.freeOther)}
              </li>
            </>
          )}
          {!f.soldOut && (
            <li>
              Pay today and it should reach by {reachesBy(true)} in Kerala, {reachesBy(false)} in other states
            </li>
          )}
          <li>Sent by courier once your UPI payment is received</li>
          <li>
            Changed your mind? See what can be sent back in <a href="/returns/">Returns &amp; refund</a>
          </li>
          <li>
            Colours can look a little different on a screen. Not sure, or something wrong with your parcel? <a href={waLink(`SUXUS | Heritage Tailor — about fabric ${f.code}: `)}>WhatsApp us</a>
          </li>
        </ul>
      </details>
    </div>
  );
}

/** How close another fabric is: same quality or collection first, then the same pattern, unit and a similar price. */
function closeness(a: Fabric, b: Fabric) {
  const quality = (f: Fabric) => f.name.split(" · ")[0].toLowerCase();
  const near = a.rate > 0 && b.rate > 0 && Math.abs(a.rate - b.rate) / a.rate <= 0.25;
  return (quality(a) === quality(b) ? 3 : 0) + (a.collection && a.collection === b.collection ? 2 : 0) + (a.pattern && a.pattern === b.pattern ? 1 : 0) + (a.unit === b.unit ? 1 : 0) + (near ? 2 : 0);
}

/** Up to four similar fabrics in stock; a tap opens one here. */
export function AlsoLike({ f, list, onOpen }: { f: Fabric; list: Fabric[]; onOpen: (f: Fabric) => void }) {
  const like = list
    .filter((x) => x.code !== f.code && !x.soldOut && (x.available ?? 0) > 0 && x.kind === f.kind && isBox(x) === isBox(f))
    .map((x, i) => ({ x, i, s: closeness(f, x) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, 4);
  if (!like.length) return null;
  return (
    <section className="fab-like" data-testid="also-like" aria-label="You may also like">
      <h4>
        You may also like <span lang="ml">ഇവയും നോക്കൂ</span>
      </h4>
      <ul>
        {like.map(({ x }) => (
          <li key={x.code}>
            <button type="button" onClick={() => onOpen(x)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.thumb ?? x.photo ?? ""} alt="" loading="lazy" />
              <span className="fab-code">{x.code}</span>
              <span className="fab-like-name">{x.name}</span>
              <span className="fab-rate">
                <Price f={x} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
