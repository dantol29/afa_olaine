import { MapPin } from "lucide-react";

import { mapsSearchUrl } from "@/lib/venue";

// The tap area is wider than the pin itself and drawn outside the layout, so it moves nothing around it.
const MAPS_LINK_CLASS = "group/map text-[#fbb040] transition-colors after:absolute after:left-1/2 after:top-1/2 after:size-10 after:-translate-x-1/2 after:-translate-y-1/2 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#fbb040]";

/** The end of an address that stays on one line with the pin, so the pin never wraps alone. Capped for an address
 *  typed without spaces, which must still be able to break. */
const KEPT_WITH_PIN = /\S{1,16}$/;

/** The amber pin that opens the address in Google Maps. `className` places it (it must position the element, for the
 *  tap area) and sizes the box; `iconClassName` sizes the pin to match. */
export function MapsLink({ address, className, iconClassName }: { address: string; className: string; iconClassName: string }) {
  return (
    <a href={mapsSearchUrl(address)} target="_blank" rel="noopener noreferrer" aria-label={`Atvērt Google Maps: ${address}`} className={`${MAPS_LINK_CLASS} ${className}`}>
      <MapPin aria-hidden="true" className={`block transition-transform group-hover/map:scale-125 ${iconClassName}`} />
    </a>
  );
}

/** An address with the pin after its last character, as part of the text. The pin stands above a card-wide link
 *  (the event card's, at z-20), so it takes its own clicks. */
export function AddressWithPin({ address }: { address: string }) {
  const tail = KEPT_WITH_PIN.exec(address)?.[0] ?? "";
  return (
    <>
      {address.slice(0, address.length - tail.length)}
      <span className="whitespace-nowrap">
        {tail}{" "}
        <MapsLink address={address} className="relative z-30 inline-block size-3.5 align-[-0.125em]" iconClassName="size-3.5" />
      </span>
    </>
  );
}
