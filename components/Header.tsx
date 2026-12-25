"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { nav } from "@/lib/site";
import { onCartChange, readCart } from "@/lib/cart";
import { Brand } from "./Logo";

export function Header() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname?.startsWith(href.replace(/\/$/, ""));

  return (
    <header className="site-header">
      <div className="wrap">
        <Brand />
        <CartLink />
        <button
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="site-nav"
          onClick={() => setOpen((o) => !o)}
        >
          <span aria-hidden="true" />
          Menu
        </button>
        <nav id="site-nav" className={`site-nav${open ? " open" : ""}`} aria-label="Main">
          <ul>
            {nav.map((item, i) => (
              <li key={item.href}>
                {item.href.includes("#") ? (
                  // a plain link: Next's Link does nothing when the address already ends in that #, so a second tap failed
                  <a href={item.href} onClick={() => setOpen(false)}>
                    <NavLabel i={i} label={item.label} />
                  </a>
                ) : (
                  <Link href={item.href} aria-current={isActive(item.href) ? "page" : undefined}>
                    <NavLabel i={i} label={item.label} />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}

function NavLabel({ i, label }: { i: number; label: string }) {
  return (
    <span>
      <span className="num">{String(i + 1).padStart(2, "0")}</span>
      {label}
    </span>
  );
}

/** Cart in the header: how many fabrics are in it (shown only when there are some). */
function CartLink() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const update = () => setN(readCart().length);
    update();
    return onCartChange(update);
  }, []);
  if (!n) return null;
  return (
    <Link href="/cart/" className="cart-link" aria-label={`Cart, ${n} fabric${n === 1 ? "" : "s"}`} data-testid="cart-link">
      Cart <span>{n}</span>
    </Link>
  );
}
