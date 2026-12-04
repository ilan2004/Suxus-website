import { TRYON_URL } from "@/lib/site";

/* The AI try-on on the ERP: the customer's own photo wearing one of our fabrics. The two phone pictures are
   placeholders until we have a real try-on result to show, used with the customer's permission. */
export function TryOnBand({ num }: { num?: string }) {
  return (
    <section className="tryon2" id="try-on">
      <div className="wrap tryon2-grid">
        <div>
          <span className="label">{num ? `${num} / ` : ""}Only at SUXUS</span>
          <h2>Try the fabric on your own photo, before you buy a metre.</h2>
          <p className="ml-line" lang="ml">
            നിങ്ങളുടെ ഫോട്ടോയിൽ തുണി ധരിച്ചു നോക്കാം — തുണി മുറിക്കുന്നതിന് മുമ്പ്.
          </p>
          <ol className="tryon2-steps">
            <li>
              <b>01</b>
              <span>Take a photo, or let us take one in the shop.</span>
            </li>
            <li>
              <b>02</b>
              <span>Pick a fabric from our stock, and the style — full sleeve, half sleeve, pocket, cuff.</span>
            </li>
            <li>
              <b>03</b>
              <span>See yourself in that shirt in about fifteen seconds.</span>
            </li>
          </ol>
          <div className="actions mt-m">
            <a className="btn gold" href={TRYON_URL} target="_blank" rel="noopener">
              Open the try-on
            </a>
          </div>
          <p className="tryon2-note">
            One free try-on per phone — WhatsApp us for a code to try more, or scan the QR in our shop. Your photo is used
            only to make the picture and is deleted after 7 days. The colour on screen can differ a little from the real
            cloth — see it in the shop before ordering.
          </p>
        </div>
        <div className="tryon2-phones" aria-hidden="true">
          <div className="tryon2-phone">
            <div className="tryon2-screen">
              <svg className="tryon2-sil" viewBox="0 0 60 80">
                <circle cx="30" cy="17" r="11" />
                <path d="M8 80c0-16 10-26 22-26s22 10 22 26z" />
              </svg>
            </div>
            <span className="tryon2-lab">Your photo</span>
          </div>
          <div className="tryon2-phone after">
            <div className="tryon2-screen">
              <img src="/suxus-fabrics.jpg" alt="" loading="lazy" />
            </div>
            <span className="tryon2-lab">Wearing PCL-001</span>
          </div>
        </div>
      </div>
    </section>
  );
}
