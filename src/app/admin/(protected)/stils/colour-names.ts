// The site's colour names: the one list the style page draws and style-guide.test.ts compares with globals.css.
// Every name is one colour, the same on the public site and in the admin. `swatch` is the background class of the
// name (written out in full, as Tailwind only builds classes it finds as text).

export type ColourName = { name: string; swatch: string; role: string };
export type ColourGroup = { title: string; note?: string; items: readonly ColourName[] };

export const COLOUR_GROUPS: readonly ColourGroup[] = [
  {
    title: "Zīmola dzeltenais",
    items: [
      { name: "brand", swatch: "bg-brand", role: "Akcents: galvenās pogas, izcēlumi, aktīvā izvēlne" },
      { name: "brand-hover", swatch: "bg-brand-hover", role: "Dzeltenā pārklājums uz kursora" },
      { name: "brand-strong", swatch: "bg-brand-strong", role: "Tumšāks dzeltenais: pogas uz kursora admin" },
      { name: "brand-deep", swatch: "bg-brand-deep", role: "Dzeltenā gradienta sākums (mūsu komanda tabulā)" },
      { name: "brand-darkest", swatch: "bg-brand-darkest", role: "Dzeltenā gradienta beigas" },
      { name: "on-brand", swatch: "bg-on-brand", role: "Teksts uz dzeltena un pelēka fona" },
    ],
  },
  {
    title: "Fons un kartītes",
    items: [
      { name: "page", swatch: "bg-page", role: "Lapas fons (publiskā daļa un admin)" },
      { name: "surface", swatch: "bg-surface", role: "Kartītes, tabulas, publiskās kartītes" },
      { name: "surface-raised", swatch: "bg-surface-raised", role: "Iezīmēta rinda, mazi bloki, joslas" },
      { name: "surface-strong", swatch: "bg-surface-strong", role: "Spēcīgāks bloks (piem., aktīva josla)" },
      { name: "surface-hover", swatch: "bg-surface-hover", role: "Rinda zem kursora, TikTok flīze" },
      { name: "field", swatch: "bg-field", role: "Ievades lauki un dziļākas publiskās kartītes" },
    ],
  },
  {
    title: "Teksts",
    items: [
      { name: "fg", swatch: "bg-fg", role: "Pamatteksts admin" },
      { name: "fg-muted", swatch: "bg-fg-muted", role: "Mazliet klusāks teksts" },
      { name: "fg-subtle", swatch: "bg-fg-subtle", role: "Piezīmes, paskaidrojumi, kājene, tabulu galvas" },
      { name: "fg-faint", swatch: "bg-fg-faint", role: "Laukā ieliktais teksts, skaitļi blakus virsrakstiem" },
    ],
  },
  {
    title: "Līnijas",
    items: [
      { name: "line", swatch: "bg-line", role: "Plāna atdalošā līnija (tabulas rindas)" },
      { name: "line-strong", swatch: "bg-line-strong", role: "Kartīšu un tabulu rāmji" },
      { name: "line-field", swatch: "bg-line-field", role: "Ievades lauku rāmis" },
    ],
  },
  {
    title: "Stāvokļi",
    note: "Brīdinājums, kļūda, veiksme un ziņa: teksta krāsa un tās mīkstais fons.",
    items: [
      { name: "warning", swatch: "bg-warning", role: "Brīdinājuma teksts un rāmis (dzeltens)" },
      { name: "warning-soft", swatch: "bg-warning-soft", role: "Brīdinājuma fons" },
      { name: "danger", swatch: "bg-danger", role: "Kļūdas teksts" },
      { name: "danger-soft", swatch: "bg-danger-soft", role: "Kļūdas fons" },
      { name: "danger-bright", swatch: "bg-danger-bright", role: "Sarkanais: kļūdas teksts un rāmis, dzēšanas ikona" },
      { name: "danger-solid", swatch: "bg-danger-solid", role: "Dzēšanas poga" },
      { name: "danger-solid-hover", swatch: "bg-danger-solid-hover", role: "Dzēšanas poga uz kursora" },
      { name: "danger-badge", swatch: "bg-danger-badge", role: "Sarkanais punkts izvēlnē" },
      { name: "success", swatch: "bg-success", role: "Veiksmes teksts un aizpildīta josla" },
      { name: "success-soft", swatch: "bg-success-soft", role: "Veiksmes fons" },
      { name: "info", swatch: "bg-info", role: "Ziņas teksts" },
      { name: "info-soft", swatch: "bg-info-soft", role: "Ziņas fons" },
    ],
  },
  {
    title: "Kluba un komandu krāsas",
    note: "Tikai nozīmītēm un datiem, nevis noformējumam.",
    items: [
      { name: "club-red", swatch: "bg-club-red", role: "Kluba sarkanais (nozīmīte bez logotipa)" },
      { name: "club-navy", swatch: "bg-club-navy", role: "Kluba zilais (nozīmīte bez logotipa)" },
      { name: "team-green", swatch: "bg-team-green", role: "Rezerves nozīmītes krāsa" },
      { name: "team-blue", swatch: "bg-team-blue", role: "Rezerves nozīmītes krāsa" },
      { name: "team-violet", swatch: "bg-team-violet", role: "Rezerves nozīmītes krāsa" },
    ],
  },
];

/** Variables of :root that are not colours of the list above: the corner radius, the four control heights and the two greys of the see-through
 *  squares. */
export const TECHNICAL_VARIABLES = ["--radius", "--control-sm", "--control-md", "--control-lg", "--control-xl", "--checker-dark", "--checker-light"];
