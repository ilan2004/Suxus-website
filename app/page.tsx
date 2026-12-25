import Link from "next/link";
import { FabricCount } from "@/components/FabricCount";
import { LinenCollection } from "@/components/LinenCollection";
import { LiveFabrics } from "@/components/LiveFabrics";
import { WhatsAppButton } from "@/components/Site";
import { TryOnBand } from "@/components/TryOnBand";
import { business, fullAddress, LINEN_COLLECTION, waLink } from "@/lib/site";

const work = [
  {
    n: "01",
    t: "School Uniforms",
    d: "Full sets by size list, stitched to the school's own pattern. Balance and delivery tracked per order.",
    href: "/school-uniforms/",
  },
  {
    n: "02",
    t: "Institutional & Corporate",
    d: "Hospitals, hotels, shops and offices. Bulk rates, repeat sizes kept on file for re-orders.",
    href: "/institutional-uniforms/",
  },
  {
    n: "03",
    t: "Tailoring",
    d: "Shirts, trousers, kurtas, churidar tops and blouses, wedding group dress, alterations. Measurements kept on file, so the next one fits the same. Embroidery on request, done with our partner unit.",
    href: "/tailoring-fabrics/",
  },
  {
    n: "04",
    t: "Fabric by the metre",
    d: "Shirting and suiting from stock. Buy the cloth alone, or buy it stitched.",
    href: "/tailoring-fabrics/#stock",
  },
];

const UNIFORM_WA = "Hello SUXUS | Heritage Tailor, I would like a rate for uniforms. Institution: , number of pieces: .";

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="wrap hero2">
          <div>
            <span className="label">Pallikkal Bazar · Malappuram</span>
            <h1>
              SUXUS
              <span className="visually-hidden"> — Heritage Tailor, uniforms and fabrics in Pallikkal, Malappuram</span>
            </h1>
            <p className="lead mt-s">
              Heritage Tailor. About 35 years at the cutting table. Uniforms, fabrics and tailoring under one roof.
            </p>
            <p className="ml-line" lang="ml">
              {business.malayalamLine}
            </p>
            <p className="services-strip">{business.strip}</p>
            <div className="actions">
              {/* a plain link: Next's Link does nothing when the address already ends in #shop, so a second tap failed */}
              <a className="btn gold" href="#shop" data-testid="hero-shop">
                Buy fabric online
              </a>
              <a className="btn" href="#try-on">
                Try fabric on your photo
              </a>
              <Link className="btn ghost" href="/school-uniforms/#enquiry">
                Uniform enquiry
              </Link>
              <WhatsAppButton className="btn ghost" />
            </div>
          </div>
          <figure className="shirtcard">
            <span className="shirtcard-cap">See it before it is cut</span>
            <div className="shirtwrap">
              <img src="/suxus-fabrics.jpg" alt="A shirt shape filled with SUXUS shirting fabrics" />
              <svg className="shirt-seam" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <g className="seam-line">
                  <path d="M50 11 V96" />
                  <path d="M22 36 L18 44" />
                  <path d="M78 36 L82 44" />
                  <rect x="57" y="30" width="14" height="13" rx="1" />
                </g>
                <g className="seam-btn">
                  <circle cx="50" cy="26" r="1" />
                  <circle cx="50" cy="42" r="1" />
                  <circle cx="50" cy="58" r="1" />
                  <circle cx="50" cy="74" r="1" />
                </g>
              </svg>
            </div>
            <figcaption className="shirtcard-foot">
              <span>Measured · Cut · Stitched in Pallikkal</span>
              <em>
                <a href="#shop">
                  <FabricCount /> fabrics in stock
                </a>
              </em>
            </figcaption>
          </figure>
        </div>
      </section>

      <LinenCollection />

      {/* the fabric shop: newest first, Add to cart right here; sent by courier */}
      <section className="section" id="shop">
        <div className="wrap">
          <div className="sechead2">
            <h2>Buy fabric online</h2>
            <p className="muted">
              Add to cart, place the order, pay by UPI when we confirm on WhatsApp — we send it by courier.{" "}
              <span lang="ml">ഓൺലൈനായി തുണി വാങ്ങാം, കൊറിയറിൽ അയച്ചുതരും.</span>
            </p>
          </div>
          <LiveFabrics limit={8} filters={false} without={LINEN_COLLECTION} moreHref="/tailoring-fabrics/#stock" />
        </div>
      </section>

      <TryOnBand />

      <section className="section" id="work">
        <div className="wrap">
          <div className="sechead2">
            <h2>What we make</h2>
            <p className="muted">One shirt or four hundred. The same cutting table either way.</p>
          </div>
          <div className="grid4">
            {work.map((w) => (
              <Link className="card4" href={w.href} key={w.t}>
                <span className="num">{w.n}</span>
                <h3>{w.t}</h3>
                <p>{w.d}</p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="craft">
        <img src="/suxus-stitching.jpg" alt="Stitching a seam at the SUXUS cutting table" loading="lazy" />
        <div className="wrap craft-in">
          <span className="label">Measured · Cut · Stitched in Pallikkal</span>
          <h2>Nothing leaves here that we did not cut ourselves.</h2>
          <p>
            Krishnankutty has been at this cutting table for about thirty-five years. Every order is measured in the shop,
            cut by hand, and checked before it goes out.
          </p>
        </div>
      </section>

      <section className="section" id="fabrics">
        <div className="wrap fabric2">
          <img src="/suxus-fabrics.jpg" alt="Shirting fabrics in stripes, checks and plain shades" loading="lazy" />
          <div>
            <h2>Shirting and suiting, kept in stock</h2>
            <p className="muted mt-s">
              Stripes, checks and plain shades, in cotton and blends. Come and feel the cloth; every piece in the showroom
              is coded, so you can ask for the same one again by its code.
            </p>
            <p className="muted">
              Not sure how it will look on you? <a href="#try-on">Use the try-on</a> before you decide.
            </p>
            <div className="facts">
              <div>
                <b>
                  <FabricCount />
                </b>
                <span>Fabrics in stock</span>
              </div>
              <div>
                <b>1.3–1.8</b>
                <span>Metres per shirt</span>
              </div>
              <div>
                <b>35</b>
                <span>Years at the table</span>
              </div>
            </div>
            <Link className="arrow-link mt-s" href="/tailoring-fabrics/#stock">
              See today&apos;s fabrics &amp; buy online
            </Link>
          </div>
        </div>
      </section>

      <section className="section paper" id="visit">
        <div className="wrap visit2">
          <div>
            <h2>Come to the shop</h2>
            <p className="muted mt-s">Kadoor Complex, Pallikkal Bazar. Bring a shirt that fits you well and we will cut to it.</p>
            <dl className="dl2">
              <div>
                <dt>Hours</dt>
                <dd>
                  Monday – Saturday, 9:00 AM – 9:00 PM
                  <br />
                  <span className="muted">Sunday closed</span>
                </dd>
              </div>
              <div>
                <dt>Phone</dt>
                <dd>
                  <a href={`tel:${business.phones[0].tel}`}>{business.phones[0].display}</a>
                </dd>
              </div>
              <div>
                <dt>WhatsApp</dt>
                <dd>
                  <a href={waLink()} target="_blank" rel="noopener">
                    Message us
                  </a>
                </dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>
                  <a href="mailto:info@suxus.shop">info@suxus.shop</a>
                </dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>
                  {fullAddress}
                  <br />
                  <a href={business.googleProfile} target="_blank" rel="noopener">
                    Open in Google Maps
                  </a>
                </dd>
              </div>
            </dl>
          </div>
          <div>
            <h3>Bulk and uniform orders</h3>
            <p className="muted mt-s">
              Schools, hospitals, hotels and offices — send the size list and we will come back with a rate and a delivery
              date. Repeat orders use the sizes already on file.
            </p>
            <div className="actions mt-s">
              <a className="btn gold" href={waLink(UNIFORM_WA)} target="_blank" rel="noopener">
                Send a uniform enquiry
              </a>
              <Link className="btn ghost" href="/institutional-uniforms/">
                Institutional uniforms
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
