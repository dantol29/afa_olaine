"use client";

import Image from "next/image";
import Link from "next/link";
import { Menu, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SiteNavLink } from "./site-nav-link";
import { SiteSearch } from "./site-search";
import { HeaderCustomLinks } from "./header-custom-links";

export function SiteHero({ photoUrl }: { photoUrl: string | null }) {
  const [hasScrolled, setHasScrolled] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const heroRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const updateHeader = () => {
      setHasScrolled((heroRef.current?.getBoundingClientRect().bottom ?? 0) <= (window.innerWidth >= 1024 ? 80 : 76));
    };
    updateHeader();
    window.addEventListener("scroll", updateHeader, { passive: true });
    window.addEventListener("resize", updateHeader);
    return () => {
      window.removeEventListener("scroll", updateHeader);
      window.removeEventListener("resize", updateHeader);
    };
  }, []);

  useEffect(() => {
    if (!isMenuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isMenuOpen]);

  return (
    <section ref={heroRef} data-site-hero className="relative z-10 h-[56svh] min-h-[320px] w-full overflow-visible bg-[#050505] md:h-[64svh] md:min-h-[440px]" aria-label="AFA Olaine">
      <header
        className={`fixed left-0 top-0 z-50 w-full overflow-visible text-white transition-[background-color,box-shadow,backdrop-filter] duration-300 ease-out motion-reduce:transition-none ${hasScrolled || isMenuOpen ? "bg-[#050505]" : "bg-transparent"}`}
        style={{
          boxShadow: hasScrolled ? "0 8px 28px rgba(0,0,0,0.32)" : "none",
          backdropFilter: hasScrolled ? "blur(12px)" : "none",
        }}
      >
        <div className="hidden lg:block">
          <div className="mx-auto flex h-20 w-[calc(100%-3rem)] max-w-[1500px] items-center justify-between pt-4 md:w-[calc(100%-10rem)]">
            <div className="flex min-w-0 flex-1 items-center">
              <Link href="/" aria-label="AFA Olaine sākumlapa" className="relative z-10 flex size-[104px] shrink-0 translate-y-3 items-center justify-center">
                <Image src="/hero-logo.png" alt="" width={94} height={94} priority className="size-[94px] object-contain" />
              </Link>
              <nav aria-label="Galvenā navigācija" className="ml-5 flex min-w-0 items-center gap-4 overflow-x-auto whitespace-nowrap [scrollbar-width:thin] [&>a]:shrink-0 font-heading text-[16px] font-semibold uppercase tracking-wide xl:gap-8 xl:text-[18px]">
                <SiteNavLink href="/">Sākums</SiteNavLink>
                <SiteNavLink href="/jaunumi">Jaunumi</SiteNavLink>
                <SiteNavLink href="/komanda">Komanda</SiteNavLink><SiteNavLink href="/akademija">Akadēmija</SiteNavLink><SiteNavLink href="/futzals">Futzāls</SiteNavLink>
                <SiteNavLink href="/speles">Spēles</SiteNavLink>
                <SiteNavLink href="/kalendars">Kalendārs</SiteNavLink>
                <HeaderCustomLinks /><SiteNavLink href="/kontakti">Kontakti</SiteNavLink>
              </nav>
            </div>
            <div className="ml-4 flex shrink-0 items-center gap-4">
              <SiteSearch className="grid size-10 place-items-center transition-colors hover:text-[#fbb040]" onOpen={() => setIsMenuOpen(false)} />
              <Link href="/admin" prefetch={false} aria-label="Profils" className="grid size-10 place-items-center transition-colors hover:text-[#fbb040]"><UserRound className="size-6" /></Link>
            </div>
          </div>
        </div>

        <div className="flex h-[76px] items-center justify-between px-6 lg:hidden">
          <Link href="/" aria-label="AFA Olaine sākumlapa" className="relative z-10 flex size-[92px] shrink-0 translate-y-3 items-center justify-center">
            <Image src="/hero-logo.png" alt="" width={88} height={88} priority className="size-[88px] object-contain" />
          </Link>
          <div className="flex items-center"><SiteSearch className="grid size-12 place-items-center text-white transition-colors hover:text-[#fbb040]" onOpen={() => setIsMenuOpen(false)} /><button
            type="button"
            onClick={() => setIsMenuOpen((open) => !open)}
            aria-expanded={isMenuOpen}
            aria-controls="mobile-navigation"
            aria-label={isMenuOpen ? "Aizvērt izvēlni" : "Atvērt izvēlni"}
            className="grid size-14 place-items-center text-white transition-colors hover:text-[#fbb040] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          >
            {isMenuOpen ? <X className="size-9" aria-hidden="true" /> : <Menu className="size-9" aria-hidden="true" />}
          </button></div>
        </div>

        {isMenuOpen && (
          <nav
            id="mobile-navigation"
            aria-label="Mobilā navigācija"
            className="site-menu-enter absolute left-0 top-full flex max-h-[calc(100dvh-76px)] min-h-[calc(100dvh-76px)] w-full flex-col overflow-y-auto border-t border-white/15 bg-[#050505] px-6 py-8 text-center font-heading text-[30px] font-semibold uppercase leading-[1.3] tracking-wide text-white shadow-[0_16px_32px_rgba(0,0,0,0.45)]"
          >
            <SiteNavLink href="/" onClick={() => setIsMenuOpen(false)} className="border-b border-white/15 py-4">
              Sākums
            </SiteNavLink>
            <SiteNavLink href="/jaunumi" onClick={() => setIsMenuOpen(false)} className="border-b border-white/15 py-4">
              Jaunumi
            </SiteNavLink>
            <SiteNavLink href="/komanda" onClick={() => setIsMenuOpen(false)} className="border-b border-white/15 py-4">Komanda</SiteNavLink><SiteNavLink href="/akademija" onClick={() => setIsMenuOpen(false)} className="border-b border-white/15 py-4">Akadēmija</SiteNavLink><SiteNavLink href="/futzals" onClick={() => setIsMenuOpen(false)} className="border-b border-white/15 py-4">Futzāls</SiteNavLink>
            <SiteNavLink href="/speles" onClick={() => setIsMenuOpen(false)} className="border-b border-white/15 py-4">
              Spēles
            </SiteNavLink>
            <SiteNavLink href="/kalendars" onClick={() => setIsMenuOpen(false)} className="border-b border-white/15 py-4">
              Kalendārs
            </SiteNavLink>
            <HeaderCustomLinks mobile onNavigate={() => setIsMenuOpen(false)} /><SiteNavLink href="/kontakti" onClick={() => setIsMenuOpen(false)} className="py-4">
              Kontakti
            </SiteNavLink>
            
          </nav>
        )}
      </header>

      <div className="absolute inset-0 overflow-visible">
        <Image
          src={photoUrl || "/info-akademija.jpg"}
          alt=""
          fill
          sizes="100vw"
          priority
          className="object-cover object-[center_40%]"
        />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[#050505]/15" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-[#050505]/70 via-[#050505]/30 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#050505]/90 via-[#050505]/40 to-transparent"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-7 mx-auto w-[calc(100%-3rem)] max-w-[1500px] sm:bottom-10 md:w-[calc(100%-10rem)]">
          <Link href="/kontakti" className="pointer-events-auto inline-flex min-h-12 items-center bg-[#fbb040] px-6 py-3 font-heading text-lg font-semibold uppercase tracking-wide text-[#050505] transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            Pievienojies
          </Link>
        </div>
        <h1 className="sr-only">AFA Olaine, futbola klubs un akadēmija Olainē</h1>
        <div aria-hidden="true" className="pointer-events-none absolute bottom-0 right-0 grid h-8 w-16 grid-cols-2 grid-rows-2 sm:h-12 sm:w-24">
          <span className="col-start-2 row-start-1 bg-[#fbb040]" />
          <span className="col-start-1 row-start-2 bg-[#fbb040]" />
          <span className="col-start-2 row-start-2 bg-[#050505]" />
        </div>
      </div>
    </section>
  );
}
