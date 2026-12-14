import type { FieldChange } from "@/components/admin/form-changes";
import type { AnswerDraft } from "@/lib/admin-sync/drafts";
import { foldForSearch } from "@/lib/admin-suggestions";
import type { MainChange } from "@/lib/rules/home-championship";
import type { ProposalKind } from "@/lib/sync/types";
import { isSameVenue } from "@/lib/venue";

// The texts of "Ko tas ietekmēs" in the admin's windows: what a changed field does to the site and to the sync, one sentence
// each, all here. A field without a text adds no line. Each was checked against the code that reads the field; the
// word "uzreiz" is not used, since caches and calendars follow with a delay.

type Effect = string | { on: string; off: string } | ((change: FieldChange) => string | null);

const byValue = (texts: Record<string, string>, otherwise: string | null = null): Effect =>
  (change) => texts[change.values[0] ?? ""] ?? otherwise;

/** A rename of a venue or an opponent, which also keeps the old name as a variant (lib/admin-directory-write.ts)
 *  unless the two are one spelling. */
const renamed = (text: string, sameName: (a: string, b: string) => boolean): Effect => (change) => (
  sameName(change.before, change.values[0] ?? "") ? text : `${text} Veco nosaukumu «${change.before}» saglabās kā nosaukuma variantu.`
);

const GAME_SCORE = "Rezultāts mainīsies spēles kartītē; ielāde to vairs nepārrakstīs, tikai ieteiks.";
const GAME_PENALTIES = "Pēcspēles sitienus rāda spēles kartītē zem rezultāta; ielāde tos vairs nepārrakstīs, tikai ieteiks.";
const GAME_EXTRA_TIME = "Papildlaiku mājaslapā nerāda; ielāde to vairs nepārrakstīs, tikai ieteiks.";
const GAME_TIME = "Datums un laiks mainīsies spēles kartītē un kalendāros; ielāde tos vairs nemainīs pati, tikai ieteiks.";
const GAME_END = "Spēles beigas mainīsies .ics kalendārā; spēles kartītē rāda tikai sākumu.";
const GAME_SIDES = "Mainīsies, kā puses sauc spēles kartītē un kuru komandu filtros un kalendāros spēle ir.";
const REGULATION = "No reglamenta aprēķina spēles beigas komandas .ics kalendārā.";
const CHAMPIONSHIP_LOGO = "Spēļu kartītēs rāda čempionāta logo; ja logo nav — nosaukumu.";
const EVENT_TIME = "Mainīsies pasākuma laiks kartītē, kalendārā un .ics.";
const EVENT_IMAGE = "Mainīsies lielais attēls pasākuma lapas augšā.";
const REMOVES_GALLERY = "Foto galerija no lapas pazudīs.";

/** The gallery list (lib/gallery-list.ts): the page's gallery will be exactly the list, or gone when it is empty. */
const galleryAsListed = (page: string): Effect => (change) => {
  // An empty list reaches here as no value (a hidden "[]" is read as empty).
  if (!change.values[0]) return REMOVES_GALLERY;
  let count = 0;
  try {
    count = (JSON.parse(change.values[0]) as { items?: unknown[] }).items?.length ?? 0;
  } catch {
    // An unreadable list is refused by the save; it says nothing here.
    return null;
  }
  return count === 0 ? REMOVES_GALLERY : `${page} blokā «Foto galerija» būs ${count} foto tieši šajā secībā, ar aprakstiem zem tiem.`;
};
const COMPANY_DETAILS = "Mainīsies lapā Kontakti, blokā «Kluba rekvizīti».";
const HOMEPAGE_PHOTO = "Mainīsies sākumlapas augšējais fona attēls.";
const OPPONENT_LOGO = "Mainīsies pretinieka logo spēļu kartītēs; admina ieliktu logo ielāde nemaina, tikai iesaka.";
const SCHEDULE: Effect = {
  on: "Avotu lasīs grafiks un «Palaist ielādi tagad»: ielāde pati pievienos un mainīs spēles.",
  off: "Avotu lasīs tikai ar roku, caur «Pārbaudīt tagad».",
};

const status = (former: string, other: string) => byValue({ former }, other);

export const SITE_EFFECTS = {
  sport: {
    mainTeamId: "Futbolā no pamatkomandas atkarīga lapa «Komanda», sākumlapas bloks un tabula; futzālā mājaslapā nekas nemainās.",
    description: "Aprakstu rāda lapas «Futzāls» augšā; futbolam mājaslapā to nerāda.",
  },
  championship: {
    name: "Nosaukumu spēļu kartītēs rāda, ja čempionātam nav logo.",
    isCurrent: {
      on: "Čempionāts būs spēļu izvēlēs un varēs kļūt par sākumlapas galveno (futbolā).",
      off: "Čempionāts pazudīs no izvēlēm un nevarēs būt sākumlapas galvenais; spēles paliek redzamas, ielāde turpinās.",
    },
    isFriendly: {
      on: "Spēļu kartītēs būs «Draudzības spēle», un vārti neskaitīsies spēlētāju profilos.",
      off: "Spēļu kartītēs būs čempionāta logo vai nosaukums, un vārti skaitīsies spēlētāju profilos.",
    },
    isScoreless: {
      on: "Aizvadītās spēles bez rezultāta vairs nebūs «Sākums» sarakstā un izvēlnes skaitlī; mājaslapa nemainās.",
      off: "Aizvadītās spēles bez rezultāta atkal gaidīs rezultātu «Sākums» sarakstā; mājaslapa nemainās.",
    },
    periods: REGULATION,
    periodMinutes: REGULATION,
    logo: CHAMPIONSHIP_LOGO,
    existingLogoId: CHAMPIONSHIP_LOGO,
    removeLogo: CHAMPIONSHIP_LOGO,
  },
  entry: {
    name: "Šis nosaukums ir mūsu puses vārds spēļu kartītēs; pēc tā ielāde atpazīst mūsu komandu.",
    // Without any team the window warns instead.
    teamIds: { on: "Pieteikuma spēles būs atzīmēto komandu filtros (Spēles, Kalendārs) un to .ics kalendāros.", off: "" },
  },
  team: {
    isActive: {
      on: "Komanda atkal būs mājaslapā: Akadēmijas vai Futzāla lapā, meklēšanā, filtros un profilos.",
      off: "Komandas bloks un filtra poga pazudīs, meklēšana to neatradīs, profilos to nerādīs; spēles un .ics kalendārs paliek.",
    },
    photo: "Komandas foto rāda Akadēmijas un Futzāla lapā; futbola pamatkomandai to nerāda.",
    removePhoto: "Akadēmijas un Futzāla lapā komandas foto vairs nebūs.",
  },
  player: {
    isVisible: {
      on: "Spēlētāja profils atvērsies, viņš būs meklēšanā un savas komandas lapā.",
      off: "Profils rādīs „nav atrasts”; spēlētāja nebūs meklēšanā un nevienas komandas lapā.",
    },
    status: status(
      "Komandu lapās spēlētāju nerādīs; profils atveras ar atzīmi «Bijušais spēlētājs».",
      "Komandas lapā spēlētāju rādīs, ja viņš ir sastāvā.",
    ),
    birthdate: "Dzimšanas datumu rāda spēlētāja profilā.",
    number: "Galvenais numurs un pozīcija ir profilā; komandas lapā rāda sastāvā ierakstītos.",
    position: "Galvenais numurs un pozīcija ir profilā; komandas lapā rāda sastāvā ierakstītos.",
    photo: "Mainīsies foto spēlētāja profilā.",
    removePhoto: "Ja galvenā foto nav, profilā rāda foto no komandas sastāva.",
  },
  staff: {
    isVisible: {
      on: "Cilvēkam būs profils; viņš būs meklēšanā un blokos «Treneri».",
      off: "Profils rādīs „nav atrasts” un blokos «Treneri» viņa nebūs; viņa rakstus parakstīs «AFA Olaine».",
    },
    status: status(
      "Blokos «Treneri» cilvēku nerādīs; profils un meklēšana paliek, profilā būs atzīme par to, ka cilvēks aizgājis.",
      "Blokos «Treneri» cilvēku rādīs, ja viņam ir amats aktīvā komandā.",
    ),
    photo: "Mainīsies foto cilvēka profilā un blokos «Treneri».",
    removePhoto: "Foto pazudīs no profila un blokiem «Treneri».",
    description: "Aprakstu rāda cilvēka profilā.",
  },
  venue: {
    name: renamed("Vietas nosaukums mainīsies visās spēļu un pasākumu kartītēs un .ics kalendāros.", isSameVenue),
    address: "Adrese mainīsies spēļu kartītēs, pasākuma lapā un komandu .ics kalendāros; kartes zīme atvērs jauno adresi.",
  },
  opponent: {
    name: renamed("Nosaukums mainīsies spēļu kartītēs un kalendārā; pēc tā un variantiem ielāde atpazīst pretinieku.",
      (a, b) => foldForSearch(a) === foldForSearch(b)),
    logo: OPPONENT_LOGO,
    removeLogo: "Spēļu kartītēs pretinieka logo vairs nebūs.",
  },
  game: {
    championshipId: "Spēles kartītē būs izvēlētā čempionāta logo vai nosaukums.",
    homeSide: GAME_SIDES,
    awaySide: GAME_SIDES,
    date: GAME_TIME,
    startTime: GAME_TIME,
    venue: "Vieta mainīsies spēles kartītē un .ics; ielāde to vairs nemainīs pati, tikai ieteiks.",
    status: byValue({
      normal: "Spēle būs redzama mājaslapā un kalendāros.",
      cancelled: "Atcelta spēle pazudīs no mājaslapas un kalendāriem.",
      technical: "Spēle būs redzama ar rezultātu un atzīmi «tehn.».",
      postponed: "Spēle paliks mājaslapā un kalendāros ar atzīmi «Pārcelta» un norādīto datumu; kad zināms jaunais laiks, ierakstiet to un atzīmējiet «Normāla».",
    }),
    homeScore: GAME_SCORE,
    awayScore: GAME_SCORE,
    homePenalties: GAME_PENALTIES,
    awayPenalties: GAME_PENALTIES,
    extraTime: GAME_EXTRA_TIME,
    endTime: GAME_END,
    periods: GAME_END,
    periodMinutes: GAME_END,
  },
  article: {
    excerpt: "Ievadu rāda raksta lapā un meklētājos; ziņu kartītēs to nerāda.",
    date: "Datums nosaka raksta vietu sarakstā; arī ar nākotnes datumu raksts ir redzams.",
    category: "Kategoriju rāda kartītē, un pēc tās filtrē lapā Jaunumi.",
    teamIds: "Komandas maina tikai filtru «Komanda» lapā Jaunumi.",
    authorStaffId: "Mainīsies autora rinda raksta lapā; slēpta cilvēka vietā būs «AFA Olaine».",
    image: "Mainīsies vāka attēls ziņu kartītē un raksta augšā.",
    galleryList: galleryAsListed("Raksta lapā"),
  },
  event: {
    date: EVENT_TIME,
    endDate: EVENT_TIME,
    startTime: EVENT_TIME,
    endTime: EVENT_TIME,
    location: "Vieta mainīsies kartītē, pasākuma lapā un .ics.",
    teamIds: "Mainīsies, kuru komandu filtros un .ics kalendāros pasākums ir; bez komandām tas ir visos.",
    description: "Aprakstu rāda tikai pasākuma lapā.",
    image: EVENT_IMAGE,
    removeImage: EVENT_IMAGE,
    galleryList: galleryAsListed("Pasākuma lapā"),
  },
  partner: {
    logo: "Logotips mainīsies sākumlapas logotipu joslā un blokā «Sponsori».",
    size: "Mainīsies logotipa augstums; secība nemainās.",
    needsWhite: {
      on: "Blokā «Sponsori» un sākumlapas logotipu joslā logotips būs balts.",
      off: "Blokā «Sponsori» un sākumlapas logotipu joslā logotips būs pelēks.",
    },
    websiteUrl: { on: "Logotips atvērs šo saiti jaunā cilnē.", off: "Logotips vairs nebūs saite." },
  },
  clubPage: {
    slug: "Mainīsies lapas adrese; vecā adrese vedīs uz jauno.",
    isPublished: { on: "Lapa būs izvēlnē un atvērsies.", off: "Lapas mājaslapā nebūs: ne izvēlnē, ne pēc adreses." },
    images: "Jaunie attēli tiek pievienoti lapas attēlu beigās.",
  },
  siteSettings: {
    legalName: COMPANY_DETAILS,
    legalAddress: "Juridisko adresi apmeklētāji neredz; tā ir tikai datos meklētājiem.",
    regNr: COMPANY_DETAILS,
    bankName: COMPANY_DETAILS,
    bankAccount: COMPANY_DETAILS,
    bankCode: COMPANY_DETAILS,
    stadiumAddress: "Stadiona adrese mainīsies lapā Kontakti un kājenē.",
    phone: "Tālrunis mainīsies lapā Kontakti un kājenē.",
    email: "E-pasts mainīsies lapā Kontakti, kājenē un pogā «Sazināties».",
    homepagePhoto: HOMEPAGE_PHOTO,
    resetHomepagePhoto: HOMEPAGE_PHOTO,
  },
  source: {
    "link:team": "Ielāde turpmāk lasīs komandas lapu no šīs adreses.",
    "link:tournament": "Ielāde turpmāk lasīs turnīra lapu no šīs adreses.",
    "link:table": "Šo saiti izmanto tikai sākumlapas līgas tabulai.",
    isScheduled: SCHEDULE,
  },
} satisfies Record<string, Record<string, Effect>>;

export type SiteEffectKey = keyof typeof SITE_EFFECTS;

/** The lines of the changed fields, each said once. */
export function siteEffectLines(key: SiteEffectKey, changes: FieldChange[]): string[] {
  const effects: Record<string, Effect> = SITE_EFFECTS[key];
  const lines = changes.map((change) => {
    const effect = effects[change.name];
    if (!effect) return null;
    if (typeof effect === "string") return effect;
    if (typeof effect === "function") return effect(change);
    return change.values.length > 0 ? effect.on : effect.off;
  });
  return [...new Set(lines.filter((line): line is string => Boolean(line)))];
}

const has = (changes: FieldChange[], name: string) => changes.some((change) => change.name === name);

/** The same for a new record; `changes` are its filled fields. */
export const NEW_RECORD_EFFECTS = {
  sport: () => ["Mājaslapā redzamas tikai to sporta veidu komandas, kuru atslēga ir „football” vai „futsal”."],
  team: (changes: FieldChange[]) => (has(changes, "isActive") ? ["Jaunā komanda būs redzama mājaslapā."] : ["Komanda mājaslapā nebūs redzama."]),
  player: (changes: FieldChange[]) => (has(changes, "isVisible")
    ? ["Spēlētājam būs profils mājaslapā; komandas lapā viņš parādīsies pēc pievienošanas sastāvam."]
    : ["Spēlētājs mājaslapā nebūs redzams."]),
  staff: (changes: FieldChange[]) => (has(changes, "isVisible")
    ? ["Cilvēkam būs profils mājaslapā; blokā «Treneri» viņš parādīsies pēc amata pievienošanas."]
    : ["Cilvēks mājaslapā nebūs redzams."]),
  game: (changes: FieldChange[]) => {
    const status = changes.find((change) => change.name === "status")?.values[0];
    if (status === "cancelled") return ["Atcelta spēle mājaslapā nav redzama."];
    if (status === "postponed") return ["Spēle parādīsies mājaslapā un kalendāros ar atzīmi «Pārcelta»."];
    return ["Spēle parādīsies mājaslapā un kalendāros."];
  },
  article: () => ["Raksts būs redzams mājaslapā, arī ar nākotnes datumu."],
  event: () => ["Pasākums parādīsies mājaslapā un kalendārā."],
  partner: () => ["Logotips parādīsies sākumlapas logotipu joslā un blokā «Sponsori»."],
  clubPage: (changes: FieldChange[]) => (has(changes, "isPublished")
    ? ["Lapa būs publicēta un redzama izvēlnē."]
    : ["Lapa mājaslapā nebūs redzama, kamēr to nepublicēs."]),
  source: (changes: FieldChange[]) => siteEffectLines("source", changes.filter((change) => change.name === "isScheduled")),
};

export const ALIAS_EFFECT = "Ielāde pēc tā atpazīs ierakstu.";
export const QUICK_SCORE_EFFECTS = ["Rezultāts parādīsies spēles kartītē mājaslapā.", "Ielāde šo rezultātu vairs nepārrakstīs."];

/** The window of «Padarīt par galveno». */
export const MAIN_CHAMPIONSHIP_EFFECT = "Sākumlapā mainīsies līgas tabula un logotips joslā.";

/** The warning of a window whose action changes the homepage's main championship by the rule: it names the new one. */
export function mainChampionshipWarning({ from, to }: MainChange): string {
  if (to === null) return `Sākumlapā vairs nebūs galvenā čempionāta (tagad „${from}”): pazudīs līgas tabula un logotips joslā.`;
  if (from === null) return `Par sākumlapas galveno čempionātu kļūs „${to}”: sākumlapā būs tā līgas tabula un logotips joslā.`;
  return `Sākumlapas galvenais čempionāts būs „${to}” (tagad „${from}”): mainīsies līgas tabula un logotips joslā.`;
}

/** The one line of each table tab's window ("Saglabāt izmaiņas"). */
export const TABLE_EFFECTS = {
  seasons: "Secība nosaka sezonu kārtību, melnraksta sezonas un to, no kura sastāva profils ņem foto.",
  teams: "Mainīsies komandu kārtība Akadēmijas un Futzāla lapā un filtros.",
  clubPages: "Mainīsies lapas vieta galvenajā izvēlnē.",
  protocol: "Pēc saglabāšanas ielāde šīs spēles protokolu vairs neaizstās; atšķirības rādīs Ieteikumos.",
  teamRoster: "Mainīsies komandas sastāvs (ja šī ir mājaslapas sezona).",
  entryRoster: "Labotos numurus un pozīcijas ielāde vairs nemainīs pati, tikai ieteiks.",
  roles: "Mainīsies lomu nosaukumi un kārtība cilvēku profilos un blokos «Treneri».",
  positions: "Mainīsies cilvēka loma profilā un blokos «Treneri».",
};

const SOURCE_VALUE = "Avota vērtību ierakstīs kā ielādes, ne kā jūsu labojumu.";
const REMEMBERED = "Ielāde turpmāk atpazīs šo nosaukumu.";
const PROTOCOL_REPLACED = "Visu spēles protokolu aizstās ar avota protokolu; labojumi tajā pazudīs.";
const PERSON_BOUND = "Cilvēku piesaistīs protokola vai sastāva rindai, un ielāde viņu turpmāk atpazīs.";

/** «Piemērot» on a card of the sync: by the answer given, or by the kind of a card applied without a choice. */
export const APPLY_EFFECTS: {
  /** A difference or disagreement about the protocol as a whole: applying it replaces every line. */
  protocol: string;
  kinds: Partial<Record<ProposalKind, string>>;
  answers: Partial<Record<AnswerDraft["kind"], string>>;
} = {
  protocol: PROTOCOL_REPLACED,
  kinds: {
    manual_differs: SOURCE_VALUE,
    late_change: SOURCE_VALUE,
    sources_disagree: SOURCE_VALUE,
    protocol_changed: PROTOCOL_REPLACED,
    logo_manual: "Pretinieka logo spēļu kartītēs nomainīsies uz avota logo.",
    same_time: "Tagad nekas nemainās: nākamā ielāde šīs rindas lasīs kā vienu spēli, kamēr tās ir vienādas.",
  },
  answers: {
    player: PERSON_BOUND,
    staff: PERSON_BOUND,
    newPlayer: "Izveidos jaunu, mājaslapā slēptu spēlētāju. " + PERSON_BOUND,
    newStaff: "Izveidos jaunu, mājaslapā slēptu cilvēku. " + PERSON_BOUND,
    side: "Notikumu ierakstīs spēles protokolā izvēlētajā pusē.",
    opponent: REMEMBERED,
    newOpponent: "Izveidos jaunu pretinieku. " + REMEMBERED,
    entry: REMEMBERED,
    venue: REMEMBERED,
    newVenue: "Izveidos jaunu vietu. " + REMEMBERED,
    team: "Ielāde turpmāk šo komandu uzskatīs par mūsu.",
    sameGame: "Avota spēli sasaistīs ar izvēlēto spēli.",
    newGame: "Izveidos jaunu spēli.",
    cancelGame: "Atcelta spēle pazudīs no mājaslapas un kalendāriem.",
    unlinkGame: "Spēle paliek; noņem tikai saiti ar šo avotu.",
  },
};
