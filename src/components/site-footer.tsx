import Image from "next/image";
import { AppLink as Link } from "@/components/app-link";
import { Mail } from "lucide-react";
import { getPublicSiteSettings } from "@/lib/site-settings";
import { FACEBOOK_URL, TIKTOK_URL, YOUTUBE_URL } from "@/lib/social-links";

const footerLinks = [
  { label: "Sākums", href: "/" },
  { label: "Jaunumi", href: "/jaunumi" },
  { label: "Spēles", href: "/speles" },
  { label: "Kalendārs", href: "/kalendars" },
  { label: "Akadēmija", href: "/akademija" },
  { label: "Futzāls", href: "/futzals" },
  { label: "Kontakti", href: "/kontakti" },
];

export async function SiteFooter() {
  const settings = await getPublicSiteSettings();
  const mailHref = `mailto:${settings.email}`;
  return (
    <footer id="contact" className="bg-page text-white">
      <div className="relative overflow-hidden">
        <div className="relative mx-auto w-[calc(100%-3rem)] max-w-[1500px] md:w-[calc(100%-10rem)]">
          <div className="pointer-events-none absolute inset-y-6 left-[7%] hidden w-[420px] opacity-[0.055] lg:block" aria-hidden="true">
            <Image src="/afaolaine-logo-outline.png" alt="" fill sizes="420px" className="object-contain" />
          </div>

          <div className="relative grid grid-cols-2 gap-x-5 gap-y-8 py-10 sm:grid-cols-2 sm:py-16 lg:grid-cols-[1.05fr_1fr_1fr_1fr_auto] lg:gap-10 lg:py-20">
        <div className="min-w-0">
          <Link href="/" aria-label="AFA Olaine sākumlapa" className="font-heading text-display-20 font-semibold uppercase leading-none transition-colors hover:text-white/70 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white sm:text-display-20">AFA Olaine</Link>
          <p className="mt-3 font-sans text-display-14 leading-[1.4] text-fg-subtle sm:mt-5">Futbola klubs<br />Olaine, Latvija</p>
          <p className="mt-3 font-sans text-display-14 leading-[1.4] text-fg-subtle sm:mt-5">Anno 2013</p>
        </div>

        <div>
          <h2 className="font-heading text-display-20 font-semibold uppercase leading-none sm:text-display-20">Kontakti</h2>
          <div className="mt-4 flex min-w-0 flex-col items-start gap-1 font-sans text-display-14 leading-[1.4] text-fg-subtle sm:mt-5 sm:gap-3">
            <a href={`tel:${settings.phone.replace(/[^+\d]/g, "")}`} className="inline-flex min-h-control-lg items-center sm:min-h-0 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">{settings.phone}</a>
            <a href={mailHref} className="inline-flex min-h-control-lg max-w-full items-center break-all sm:min-h-0 sm:break-normal transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">{settings.email}</a>
          </div>
        </div>

        <nav aria-label="Kājenes navigācija">
          <h2 className="font-heading text-display-20 font-semibold uppercase leading-none sm:text-display-20">Citi</h2>
          <ul className="mt-4 space-y-0 font-sans text-display-14 leading-[1.4] text-fg-subtle sm:mt-5 sm:space-y-3">
            {footerLinks.map(({ label, href }) => (
              <li key={label}>
                <Link href={href} className="inline-flex min-h-control-lg items-center sm:min-h-0 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">{label}</Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0">
          <h2 className="font-heading text-display-20 font-semibold uppercase leading-none">Stadions</h2>
          <address className="mt-4 font-sans text-display-14 not-italic leading-[1.4] text-fg-subtle sm:mt-5">
            <span className="block">Olaines pilsētas stadions</span>
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(settings.stadiumAddress)}`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-control-lg items-center transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white sm:mt-3 sm:min-h-0">{settings.stadiumAddress}</a>
          </address>
        </div>

        <nav aria-label="AFA Olaine sociālie tīkli" className="col-span-2 flex flex-wrap items-center justify-start gap-3 sm:col-span-1 sm:items-start sm:gap-5 lg:justify-end">
          <a href={FACEBOOK_URL} target="_blank" rel="noopener noreferrer" aria-label="Facebook" className="grid size-control-lg place-items-center sm:size-6 transition-opacity hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true"><path d="M14.5 24V13.1h3.7l.55-4.3H14.5V6.1c0-1.25.35-2.1 2.13-2.1H19V.2A31 31 0 0 0 15.5 0C12.1 0 9.7 2.1 9.7 6v2.8H6v4.3h3.7V24h4.8Z" /></svg>
          </a>
          <a href={TIKTOK_URL} target="_blank" rel="noopener noreferrer" aria-label="TikTok" className="grid size-control-lg place-items-center sm:size-6 transition-opacity hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            <Image src="/footer-tiktok.svg" alt="" width={20} height={20} className="size-5 object-contain" />
          </a>
          <a href={YOUTUBE_URL} target="_blank" rel="noopener noreferrer" aria-label="YouTube" className="grid size-control-lg place-items-center sm:size-6 transition-opacity hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true"><rect x="1" y="4.5" width="22" height="15" rx="4" fill="currentColor" /><path d="m10 8.5 6 3.5-6 3.5v-7Z" className="fill-page" /></svg>
          </a>
          <a href={mailHref} aria-label="E-pasts" className="grid size-control-lg place-items-center sm:size-6 transition-opacity hover:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            <Mail className="size-5" aria-hidden="true" />
          </a>
        </nav>
          </div>
        </div>
      </div>

      <div className="relative">
        <div className="mx-auto flex w-[calc(100%-3rem)] max-w-[1500px] flex-row flex-wrap items-center justify-between gap-x-4 gap-y-3 py-5 font-sans text-display-12 leading-5 text-fg-subtle sm:text-display-14 sm:items-center sm:justify-between md:w-[calc(100%-10rem)]">
          <p>© 2026. ALL RIGHTS RESERVED</p>
          <a href="https://42days.eu/lv" target="_blank" rel="noopener noreferrer" className="flex w-fit items-center gap-2 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
            <span>Izstrādājis</span>
            <Image src="/42logo-white.webp" alt="42days" width={42} height={28} className="h-6 w-9 object-contain" />
          </a>
        </div>
      </div>
    </footer>
  );
}
