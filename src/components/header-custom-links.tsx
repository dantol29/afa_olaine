"use client";

import { createContext, useContext, type ReactNode } from "react";
import { SiteNavLink } from "./site-nav-link";
import { SITE_MENU, SITE_MENU_LAST } from "@/lib/site-menu";

type CustomPageLink = { title: string; slug: string };
const CustomPageLinks = createContext<CustomPageLink[]>([]);

export function CustomPageLinksProvider({ pages, children }: { pages: CustomPageLink[]; children: ReactNode }) {
  return <CustomPageLinks.Provider value={pages}>{children}</CustomPageLinks.Provider>;
}

/** Every entry of the site's menu, in order. `mobile` draws the rows of the opened menu. */
export function SiteMenuLinks({ mobile = false, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  return <>
    {SITE_MENU.map(({ href, label }) => <SiteNavLink key={href} href={href} onClick={onNavigate} className={mobile ? "border-b border-white/15 py-4" : ""}>{label}</SiteNavLink>)}
    <HeaderCustomLinks mobile={mobile} onNavigate={onNavigate} />
    <SiteNavLink href={SITE_MENU_LAST.href} onClick={onNavigate} className={mobile ? "py-4" : ""}>{SITE_MENU_LAST.label}</SiteNavLink>
  </>;
}

function HeaderCustomLinks({ mobile = false, onNavigate }: { mobile?: boolean; onNavigate?: () => void }) {
  const pages = useContext(CustomPageLinks);
  return <>{pages.map((page) => <SiteNavLink key={page.slug} href={`/klubs/${page.slug}`} onClick={onNavigate} className={mobile ? "border-b border-white/15 py-4" : "shrink-0"}>{page.title}</SiteNavLink>)}</>;
}
