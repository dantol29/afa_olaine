"use client";

import { Section, Specimen } from "./section";

// «Mūsu stils»: the first screen of the style page. Few colours, two fonts and five kinds of text, each with its job,
// so the owner sees at once what the site looks like. The values are read from the page, never typed.

/** The colour the browser really paints on the element, as #rrggbb. */
function paintedHex(element: HTMLElement, property: "backgroundColor") {
  // Only rgb()/rgba(): any other format (oklch of an unrepainted Tailwind colour) would give a meaningless code.
  const painted = getComputedStyle(element)[property];
  if (!/^rgba?\(/.test(painted)) return "";
  const [red, green, blue] = painted.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number);
  return `#${[red, green, blue].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

const COLOURS = [
  { name: "Melns", token: "page", job: "Publiskās daļas fons un admin lapa", paint: "bg-page", frame: "border border-line-strong" },
  { name: "Dzeltens", token: "brand", job: "Akcents: galvenās pogas, izcēlumi, aktīvā izvēlne", paint: "bg-brand", frame: "" },
  { name: "Balts", token: "white", job: "Virsraksti un teksts uz tumša fona", paint: "bg-white", frame: "" },
  { name: "Kartīte", token: "surface", job: "Admin kartītes un tabulas", paint: "bg-surface", frame: "border border-line-strong" },
  { name: "Lauks", token: "field", job: "Admin ievades lauku fons", paint: "bg-field", frame: "border border-line-strong" },
  { name: "Iezīmējums", token: "surface-raised", job: "Iezīmēta rinda, mazi bloki un joslas", paint: "bg-surface-raised", frame: "border border-line-strong" },
  { name: "Gaiši pelēks", token: "fg-subtle", job: "Otršķirīgs teksts un piezīmes", paint: "bg-fg-subtle", frame: "" },
] as const;

const TEXTS = [
  { name: "Lapas virsraksts", where: "admin lapas augšā (h1, līdz 56 px)", className: "font-heading text-4xl font-semibold uppercase leading-none text-white", sample: "Spēles" },
  { name: "Sadaļas virsraksts", where: "kartītes un sadaļas", className: "font-heading text-lg font-extrabold text-fg", sample: "Nākamās spēles" },
  { name: "Teksts", where: "lielākā daļa vietnes", className: "text-sm", sample: "AFA Olaine pret Parauga komandu, 12. decembrī" },
  { name: "Piezīme", where: "paskaidrojumi zem laukiem", className: "text-xs text-fg-subtle", sample: "Redzams tikai administratoriem" },
  { name: "Publiskais virsraksts", where: "publiskā daļa, kartītes", className: "font-heading text-3xl font-semibold uppercase", sample: "AFA Olaine" },
] as const;

export function StyleIdentity() {
  return (
    <Section id="identity" title="Mūsu stils">
      <Specimen name="Krāsas" source="Publiskā daļa ir melna ar dzeltenu akcentu; admin ir tumša tēma ar to pašu dzelteno">
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-7">
          {COLOURS.map(({ name, token, job, paint, frame }) => (
            <li key={name} className="min-w-0 text-xs text-fg-subtle">
              <span ref={(swatch) => { if (swatch) swatch.nextElementSibling!.textContent = paintedHex(swatch, "backgroundColor"); }} className={`mb-1 block h-14 ${paint} ${frame}`} />
              <span className="block"></span>
              <span className="block text-sm font-semibold text-fg">{name} <span className="font-normal text-fg-subtle">· {token}</span></span>
              <span className="block">{job}</span>
            </li>
          ))}
        </ul>
      </Specimen>
      <Specimen name="Fonti" source="src/app/layout.tsx">
        <div className="grid gap-4 sm:grid-cols-2">
          <p className="font-heading text-3xl font-semibold uppercase">Oswald<span className="block text-xs font-normal normal-case text-fg-subtle">virsraksti, publiskās pogas, cipari</span></p>
          <p className="font-sans text-3xl">Titillium Web<span className="block text-xs text-fg-subtle">viss pārējais teksts</span></p>
        </div>
      </Specimen>
      <Specimen name="Teksta veidi" source="Pieci veidi, ar kuriem pietiek gandrīz visur; lielie cipari uz spēlētāju un spēļu kartītēm ir līdz 210 px">
        <ul className="flex flex-col divide-y divide-line">
          {TEXTS.map(({ name, where, className, sample }) => (
            <li key={name} className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr] sm:items-baseline sm:gap-4">
              <span className="text-xs text-fg-subtle"><span className="block font-semibold text-fg">{name}</span>{where}</span>
              <span className={className}>{sample}</span>
            </li>
          ))}
        </ul>
      </Specimen>
    </Section>
  );
}
