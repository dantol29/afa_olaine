import Image from "next/image";
import { AppLink as Link } from "@/components/app-link";
import { ChevronRight, House } from "lucide-react";

export function InnerPageHero({ title, id }: { title: string; id: string }) {
  return (
    <section
      aria-labelledby={id}
      data-site-hero
      className="inner-hero-glow relative isolate flex min-h-[400px] items-end overflow-hidden pt-24 md:min-h-[460px] md:pt-28"
    >
      <Image src="/afaolaine-logo-outline.png" alt="" width={700} height={700} className="pointer-events-none absolute left-[72%] top-[60%] size-[340px] max-w-none -translate-x-1/2 -translate-y-1/2 object-contain opacity-20 md:left-[57%] md:top-[65%] md:size-[520px]" />
      <nav aria-label="Atpakaļceļš" className="absolute inset-x-0 top-24 z-10 hidden md:top-28 md:block">
        <div className="mx-auto flex w-[calc(100%-3rem)] max-w-[1500px] items-center gap-3 pl-12 text-sm font-semibold text-white/65 md:w-[calc(100%-10rem)] md:pl-24">
          <Link href="/" aria-label="Sākums" className="transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"><House className="size-5" aria-hidden="true" /></Link>
          <ChevronRight className="size-4" aria-hidden="true" />
          <span aria-current="page" className="font-heading text-base uppercase text-white/80">{title}</span>
        </div>
      </nav>
      <div className="relative z-10 mx-auto w-[calc(100%-3rem)] max-w-[1500px] pb-32 md:w-[calc(100%-10rem)] md:pb-36">
        <h1 id={id} className="site-page-title font-heading text-display-60 font-semibold uppercase leading-[0.9] tracking-[-0.035em] sm:text-display-76 lg:text-display-96">{title}</h1>
      </div>
    </section>
  );
}
