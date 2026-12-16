import Image from "next/image";

import { partnerLogoToneClass } from "@/lib/partner-logo-tone";
import type { PartnerWithLogo } from "@/lib/partners-server";

export type Sponsor = Pick<PartnerWithLogo, "id" | "name" | "logoUrl" | "logoWidth" | "logoHeight" | "size" | "needsWhite" | "websiteUrl">;

export function SponsorShowcase({ partners, contactEmail }: { partners: Sponsor[]; contactEmail: string }) {
  if (partners.length === 0) return null;

  return (
    <section aria-label="Sponsori" className="bg-page pb-20 pt-16 text-white sm:pb-24 sm:pt-20">
      <div className="mx-auto w-[calc(100%-3rem)] max-w-[1500px] md:w-[calc(100%-10rem)]">
        <div className="flex flex-wrap items-center justify-between gap-5">
          <h2 className="font-heading text-display-36 font-semibold uppercase leading-none sm:text-display-42">Sponsori</h2>
          <a href={`mailto:${contactEmail}`} className="border border-white/35 px-5 py-3 font-heading text-sm font-semibold uppercase transition-colors hover:border-white hover:bg-white hover:text-on-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">Sazināties</a>
        </div>

        <ul className="mt-10 grid grid-cols-2 items-center gap-x-8 gap-y-12 sm:mt-12 sm:grid-cols-3 sm:gap-y-16 lg:grid-cols-6">
          {partners.map((partner) => {
            const logo = (
              <Image
                src={partner.logoUrl}
                alt={partner.name}
                width={partner.logoWidth}
                height={partner.logoHeight}
                className={`max-w-full object-contain opacity-75 transition-opacity hover:opacity-100 ${partner.size === "sm" ? "max-h-12" : "max-h-20"} ${partnerLogoToneClass(partner.needsWhite)}`}
              />
            );

            return (
              <li key={partner.id} className="flex min-h-20 items-center justify-center">
                {partner.websiteUrl ? (
                  <a href={partner.websiteUrl} target="_blank" rel="noopener noreferrer" aria-label={partner.name} className="flex min-h-control-xl items-center justify-center outline-offset-4 focus-visible:outline-2 focus-visible:outline-white">{logo}</a>
                ) : logo}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
