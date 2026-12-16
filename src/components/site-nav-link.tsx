"use client";

import { AppLink as Link } from "@/components/app-link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState, type MouseEventHandler, type ReactNode } from "react";

import { isMenuItemActive } from "@/lib/site-menu";

type MenuSection = { section: string | null; setSection: (path: string | null) => void };
const MenuSectionContext = createContext<MenuSection>({ section: null, setSection: () => {} });

/** Lets a page shown under another address (the admin's preview) say which section the menu marks. */
export function MenuSectionProvider({ children }: { children: ReactNode }) {
  const [section, setSection] = useState<string | null>(null);
  return <MenuSectionContext.Provider value={{ section, setSection }}>{children}</MenuSectionContext.Provider>;
}

export function useSetMenuSection() {
  return useContext(MenuSectionContext).setSection;
}

export function SiteNavLink({
  href,
  children,
  className = "",
  onClick,
}: {
  href: string;
  children: ReactNode;
  className?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}) {
  const pathname = usePathname();
  const { section } = useContext(MenuSectionContext);
  const active = isMenuItemActive(href, section ?? pathname);

  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`${className} site-nav-link transition-colors hover:text-brand ${active ? "text-brand" : ""}`}
    >
      {children}
    </Link>
  );
}
