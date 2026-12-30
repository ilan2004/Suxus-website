import Link from "next/link";
import type { ReactNode } from "react";
import { business, fullAddress, waLink } from "@/lib/site";
import { policies, POLICY_UPDATED } from "@/lib/policy";
import { PageHero } from "./Site";

/** One policy page: the title, a short summary (with Malayalam), then the parts, and links to the other policies. */
export function PolicyPage({ href, title, ml, lead, children }: { href: string; title: string; ml: string; lead: string; children: ReactNode }) {
  return (
    <>
      <PageHero index="—" label="Help" title={title} ml={ml}>
        <p>{lead}</p>
      </PageHero>
      <section className="section paper">
        <div className="wrap policy">
          {children}
          <PolicyPart title="Talk to us">
            <p>
              WhatsApp or call <a href={`tel:${business.phones[0].tel}`}>{business.phones[0].display}</a>, or email <a href={`mailto:${business.email}`}>{business.email}</a>. For a complaint, ask for Sahim KT.
            </p>
            <p>SUXUS | Heritage Tailor, {fullAddress}. Monday to Saturday, 9 AM to 9 PM.</p>
          </PolicyPart>
          <nav className="policy-nav" aria-label="Other policies">
            {policies
              .filter((p) => p.href !== href)
              .map((p) => (
                <Link key={p.href} href={p.href}>
                  {p.label}
                </Link>
              ))}
          </nav>
          <p className="muted small">Last updated: {POLICY_UPDATED}</p>
        </div>
      </section>
    </>
  );
}

export function PolicyPart({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section className="policy-part" id={id}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function PolicyWhatsApp({ text, label }: { text: string; label: string }) {
  return (
    <p>
      <a className="btn" href={waLink(`SUXUS | Heritage Tailor — ${text}`)} target="_blank" rel="noopener">
        {label}
      </a>
    </p>
  );
}
