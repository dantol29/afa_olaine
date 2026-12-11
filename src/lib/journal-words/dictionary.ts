// The words of the journal: for every table the journal can hold, its name and, for every column, the label the admin
// forms use for it, or HIDDEN for a service column. journal-words.test.ts fails when the schema has a table or a column
// that is not listed here. Pure: no database, no markup.
import { GENDER_LABELS, STATUS_LABELS } from "@/lib/club-labels";
import { EVENT_KIND_LABELS } from "@/lib/protocol-form";
import { SOURCE_TYPES } from "@/lib/source-types";

export const HIDDEN = "hidden";

export type FieldFormat =
  /** As stored. */
  | "text"
  /** Rich text: shown without its markup. */
  | "html"
  /** "YYYY-MM-DD" as the admin reads a date. */
  | "date"
  | "birthdate"
  /** jā / nē. */
  | "flag"
  /** Only whether there is a photo; which file it is says nothing to the admin. */
  | "photo"
  /** The number of another record (the schema's foreign key says which table): shown by its name. */
  | "ref"
  /** A place in a list, stored from 0. */
  | "place"
  /** "home" / "away" as the name of that side of the game. */
  | "side";

export type Field = {
  label: string;
  format?: FieldFormat;
  /** Words for stored values; a value outside the list is shown as stored. */
  options?: Readonly<Record<string, string>>;
  /** What an empty value means; "—" when not given. */
  empty?: string;
  /** The row's heading already says it, so a created or deleted row does not repeat it. */
  inHeading?: boolean;
  /** Show on create and delete even when it is the column's default. */
  keepDefault?: boolean;
};

export type TableWords = {
  label: string;
  /** Used instead of `label` on the card of the record the row belongs to ("Sastāvs" on a game). */
  short?: string;
  /** Latvian agreement of "izveidots / mainīts / dzēsts". */
  gender: "m" | "f" | "mp";
  /** A part or a link of another record: it is added and removed, and its heading reads "Label: name". */
  isPart?: boolean;
  /** Columns in the order their lines are shown. */
  fields: Readonly<Record<string, Field | typeof HIDDEN>>;
};

const SERVICE = { id: HIDDEN, created_at: HIDDEN } as const;

const flag = (label: string, more: Partial<Field> = {}): Field => ({ label, format: "flag", ...more });
const ref = (label: string, more: Partial<Field> = {}): Field => ({ label, format: "ref", ...more });
const owner = (label: string): Field => ref(label, { inHeading: true });
const photo = (label: string, more: Partial<Field> = {}): Field => ({ label, format: "photo", ...more });
const html = (label: string): Field => ({ label, format: "html" });
const date = (label: string): Field => ({ label, format: "date" });
const text = (label: string, more: Partial<Field> = {}): Field => ({ label, ...more });
const place: Field = { label: "Vieta sarakstā", format: "place" };

const STATUS: Field = { label: "Statuss", options: STATUS_LABELS };
const POSITION_EMPTY = "nav norādīta";
const SOURCE_OPTIONS = Object.fromEntries(SOURCE_TYPES.map((type) => [type.key, type.label]));
export const SOURCE_LINK_OPTIONS: Readonly<Record<string, string>> = Object.fromEntries(SOURCE_TYPES.flatMap((type) => type.links.map((link) => [link.name, link.label])));
// The next four repeat the option texts written inside their forms.
export const GAME_STATUS_OPTIONS = { normal: "Normāla", cancelled: "Atcelta", technical: "Tehniskais rezultāts", postponed: "Pārcelta" };
const LAYOUT_OPTIONS = { gallery: "Foto galerija zem teksta", sidebar: "Attēli labajā kolonnā" };
const BUTTON_STYLE_OPTIONS = { primary: "Zelta poga", outline: "Kontūra" };
const PARTNER_SIZE_OPTIONS = { lg: "Liels", sm: "Mazs" };
const SIDE_OPTIONS = { home: "saimnieki", away: "viesi" };
const ARTICLE_CATEGORY_OPTIONS = Object.fromEntries(["Klubs", "Komandas", "Spēles", "Treniņi", "Pasākumi"].map((name) => [name, name]));

const SIDE: Field = { label: "Komanda", format: "side", options: SIDE_OPTIONS };

function aliasWords(label: string, ownerColumn: string, ownerLabel: string): TableWords {
  return {
    label, short: "Variants", gender: "m", isPart: true,
    fields: {
      ...SERVICE,
      [ownerColumn]: owner(ownerLabel),
      value: text("Vērtība"),
      kind: text("Veids", { options: { name: "vārds", external_id: "avota numurs" } }),
      source_type: text("Avots", { options: SOURCE_OPTIONS }),
    },
  };
}

function galleryWords(label: string, ownerColumn: string | null, ownerLabel = ""): TableWords {
  return {
    label, short: "Foto", gender: "m", isPart: true,
    fields: {
      ...SERVICE,
      ...(ownerColumn ? { [ownerColumn]: owner(ownerLabel) } : {}),
      photo_id: photo("Foto", { inHeading: true }),
      caption: text("Apraksts"),
      alt: text("Alternatīvais teksts"),
      position: place,
    },
  };
}

/** Not a table: the one row the move to schema 1.0.0 wrote (its lists and losses are for the programmer). */
export const MIGRATION_TABLE = "database";

/**
 * The rows of a person's click on a service table (audit-write.ts CLICK_TABLES): they change no club data, so they have
 * no field words, only what was clicked and what was done.
 */
export const CLICK_WORDS: Readonly<Record<string, {
  label: string;
  /** The heading reads "Label: name" instead of "Label № N". */
  namedByLabel?: boolean;
  done: (after: Readonly<Record<string, unknown>> | null) => string;
}>> = {
  sync_proposals: { label: "Ieteikums", done: (after) => (after?.status === "open" ? "atvērts no jauna" : "noraidīts") },
  sync_runs: { label: "Ielāde", done: () => "palaista ar roku" },
  sync_ignored_games: { label: "Dzēstā spēle", namedByLabel: true, done: () => "atgriezta ielādei" },
};

export const TABLE_WORDS: Readonly<Record<string, TableWords>> = {
  sports: {
    label: "Sporta veids", gender: "m",
    fields: {
      ...SERVICE, name: text("Nosaukums"), key: text("Atslēga"), main_team_id: ref("Pamatkomanda"),
      current_season_id: ref("Pašreizējā sezona"), description: html("Sadaļas apraksts"),
    },
  },
  seasons: {
    label: "Sezona", gender: "f",
    fields: { ...SERVICE, name: text("Nosaukums"), sport_id: ref("Sporta veids"), sort_order: text("Secība") },
  },
  teams: {
    label: "Komanda", gender: "f",
    fields: {
      ...SERVICE, name: text("Nosaukums"), sport_id: ref("Sporta veids"), gender: text("Dzimums", { options: GENDER_LABELS }),
      sort: text("Secība"), is_active: flag("Aktīva", { keepDefault: true }), group_photo_id: photo("Komandas foto"),
    },
  },
  players: {
    label: "Spēlētājs", gender: "m",
    fields: {
      ...SERVICE, name: text("Vārds, uzvārds"), birthdate: { label: "Dzimšanas datums", format: "birthdate" },
      admin_note: text("Administratora piezīme"), nationality: text("Pilsonība"), number: text("Galvenais numurs"),
      position: text("Galvenā pozīcija", { empty: POSITION_EMPTY }), status: STATUS, is_visible: flag("Rādīt mājaslapā"),
      photo_id: photo("Galvenais foto"),
    },
  },
  team_rosters: {
    label: "Komandas sastāvs", short: "Sastāvs", gender: "m", isPart: true,
    fields: {
      ...SERVICE, player_id: owner("Spēlētājs"), team_id: owner("Komanda"), season_id: owner("Sezona"), number: text("Numurs"),
      position: text("Pozīcija", { empty: POSITION_EMPTY }), has_left: flag("Aizgājis"), photo_id: photo("Foto šajā komandā"),
    },
  },
  staff: {
    label: "Cilvēks", gender: "m",
    fields: {
      ...SERVICE, name: text("Vārds, uzvārds"), birthdate: { label: "Dzimšanas datums", format: "birthdate" }, status: STATUS,
      is_visible: flag("Rādīt mājaslapā"), player_id: ref("Saistītais spēlētājs"), photo_id: photo("Foto"),
      description: html("Apraksts"),
    },
  },
  staff_roles: { label: "Loma", gender: "f", fields: { ...SERVICE, name: text("Nosaukums"), sort_order: text("Secība") } },
  staff_positions: {
    label: "Amats", gender: "m", isPart: true,
    fields: { ...SERVICE, staff_id: owner("Cilvēks"), role_id: ref("Loma"), team_id: ref("Komanda", { empty: "Klubs", inHeading: true }) },
  },
  championships: {
    label: "Čempionāts", gender: "m",
    fields: {
      ...SERVICE, name: text("Nosaukums"), season_id: ref("Sezona"),
      players_per_side: text("Spēlētāju skaits laukumā", { empty: "nav norādīts" }), periods: text("Puslaiki"),
      period_minutes: text("Minūtes puslaikā"), sort_order: text("Secība"), is_current: flag("Aktuāls", { keepDefault: true }),
      is_friendly: flag("Draudzības spēles"), is_scoreless: flag("Rezultātu neuzskaita"), logo_photo_id: photo("Logo"),
    },
  },
  entries: {
    label: "Pieteikums", gender: "m",
    fields: { ...SERVICE, name: text("Nosaukums"), championship_id: ref("Čempionāts") },
  },
  entry_teams: {
    label: "Saistītā komanda", gender: "f", isPart: true,
    fields: { entry_id: owner("Pieteikums"), team_id: owner("Komanda") },
  },
  entry_rosters: {
    label: "Pieteikuma sastāvs", short: "Sastāvs", gender: "m", isPart: true,
    fields: {
      ...SERVICE, entry_id: owner("Pieteikums"), player_id: owner("Spēlētājs"), number: text("Numurs"),
      position: text("Pozīcija", { empty: POSITION_EMPTY }),
    },
  },
  sources: {
    label: "Avots", gender: "m", isPart: true,
    fields: {
      ...SERVICE, entry_id: owner("Pieteikums"), type: text("Veids", { options: SOURCE_OPTIONS }),
      // The admin does not show whether a connection may write: a new one has it on.
      is_enabled: HIDDEN,
      is_scheduled: flag("Ielādēt automātiski", { keepDefault: true }),
    },
  },
  source_links: {
    label: "Avota saite", gender: "f", isPart: true,
    fields: { ...SERVICE, source_id: owner("Avots"), name: text("Saite", { options: SOURCE_LINK_OPTIONS, inHeading: true }), url: text("Adrese") },
  },
  games: {
    label: "Spēle", gender: "f",
    fields: {
      ...SERVICE,
      home_entry_id: ref("Saimnieki"), home_opponent_id: ref("Saimnieki"),
      away_entry_id: ref("Viesi"), away_opponent_id: ref("Viesi"),
      date: date("Datums"), start_time: text("Sākuma laiks"), end_time: text("Faktiskās beigas"), venue_id: ref("Vieta"),
      round: text("Kārta"), status: text("Stāvoklis", { options: GAME_STATUS_OPTIONS }),
      home_score: text("Saimnieku vārti"), away_score: text("Viesu vārti"), extra_time: flag("Bija papildlaiks"),
      home_penalties: text("Saimnieku pēcspēles sitieni"), away_penalties: text("Viesu pēcspēles sitieni"),
      players_per_side: text("Spēlētāju skaits", { empty: "kā čempionātam" }),
      periods: text("Puslaiki", { empty: "kā čempionātam" }), period_minutes: text("Minūtes puslaikā", { empty: "kā čempionātam" }),
      attendance: text("Skatītāji"), notes: text("Piezīme"),
    },
  },
  game_sources: {
    label: "Spēles avots", short: "Avots", gender: "m", isPart: true,
    fields: {
      ...SERVICE, game_id: owner("Spēle"), source_id: owner("Avots"), external_id: text("Spēles numurs avotā"),
      url: text("Protokola adrese"), last_seen_at: HIDDEN,
    },
  },
  game_events: {
    label: "Spēles notikums", short: "Notikums", gender: "m", isPart: true,
    fields: {
      ...SERVICE, game_id: owner("Spēle"), kind: text("Veids", { options: EVENT_KIND_LABELS }),
      side: { label: "Puse", format: "side", options: SIDE_OPTIONS },
      player_id: ref("Spēlētājs"), player_name: text("Spēlētājs"),
      second_player_id: ref("Otrs dalībnieks"), second_player_name: text("Otrs dalībnieks"),
      minute: text("Minūte"), added_minutes: text("Papildminūtes"), second: text("Sekunde"), sequence: place,
    },
  },
  game_lineups: {
    label: "Spēles sastāvs", short: "Sastāvs", gender: "m", isPart: true,
    fields: {
      ...SERVICE, game_id: owner("Spēle"), player_id: owner("Spēlētājs"), side: SIDE, number: text("Numurs"),
      is_starter: text("Sastāvā", { options: { true: "pamatsastāvā", false: "rezervē", 1: "pamatsastāvā", 0: "rezervē" }, empty: "nav norādīts" }),
      is_captain: flag("Kapteinis"), is_goalkeeper: flag("Vārtsargs"),
    },
  },
  game_staff: {
    label: "Spēles vadība", short: "Vadība", gender: "f", isPart: true,
    fields: { ...SERVICE, game_id: owner("Spēle"), staff_id: owner("Cilvēks"), side: SIDE, role_text: text("Loma") },
  },
  game_referees: {
    label: "Spēles tiesnesis", short: "Tiesnesis", gender: "m", isPart: true,
    fields: { ...SERVICE, game_id: owner("Spēle"), name: text("Vārds, uzvārds", { inHeading: true }), role_text: text("Loma") },
  },
  opponents: {
    label: "Pretinieks", gender: "m",
    fields: { ...SERVICE, name: text("Nosaukums"), sport_id: ref("Sporta veids"), logo_photo_id: photo("Logo") },
  },
  venues: { label: "Vieta", gender: "f", fields: { ...SERVICE, name: text("Nosaukums"), address: text("Adrese") } },
  player_aliases: aliasWords("Spēlētāja variants", "player_id", "Spēlētājs"),
  staff_aliases: aliasWords("Vārda variants", "staff_id", "Cilvēks"),
  venue_aliases: aliasWords("Vietas variants", "venue_id", "Vieta"),
  opponent_aliases: aliasWords("Pretinieka variants", "opponent_id", "Pretinieks"),
  entry_aliases: aliasWords("Pieteikuma variants", "entry_id", "Pieteikums"),
  photos: { label: "Foto", gender: "m", fields: { ...SERVICE, url: text("Fails"), width: HIDDEN, height: HIDDEN } },
  event_photos: galleryWords("Notikuma foto", "event_id", "Kluba notikums"),
  article_photos: galleryWords("Raksta foto", "article_id", "Raksts"),
  club_page_photos: galleryWords("Lapas foto", "club_page_id", "Kluba lapa"),
  home_photos: galleryWords("Sākumlapas attēls", null),
  articles: {
    label: "Raksts", gender: "m",
    fields: {
      ...SERVICE, title: text("Virsraksts"), excerpt: text("Ievads"), date: date("Datums"),
      category: text("Kategorija", { options: ARTICLE_CATEGORY_OPTIONS }), author_staff_id: ref("Autors"), photo_id: photo("Attēls"),
      body: html("Raksta teksts"),
      // Made from the title; the form has no such field.
      slug: HIDDEN,
    },
  },
  article_teams: {
    label: "Raksta komanda", short: "Komanda", gender: "f", isPart: true,
    fields: { article_id: owner("Raksts"), team_id: owner("Komanda") },
  },
  events: {
    label: "Kluba notikums", gender: "m",
    fields: {
      ...SERVICE, title: text("Nosaukums"), date: date("Datums"), end_date: date("Beigu datums"), start_time: text("Sākuma laiks"),
      end_time: text("Beigu laiks"), venue_id: ref("Vieta"), notes: text("Piezīmes"), description: html("Apraksts"),
      photo_id: photo("Galvenais attēls"),
    },
  },
  event_teams: {
    label: "Notikuma komanda", short: "Komanda", gender: "f", isPart: true,
    fields: { event_id: owner("Kluba notikums"), team_id: owner("Komanda") },
  },
  club_pages: {
    label: "Kluba lapa", gender: "f",
    fields: {
      ...SERVICE, title: text("Virsraksts"), slug: text("Lapas saite"), description: text("Īsais apraksts"), body: html("Lapas teksts"),
      display_order: text("Secība izvēlnē"), is_published: flag("Publicēta un redzama izvēlnē", { keepDefault: true }),
      layout: text("Attēlu izkārtojums", { options: LAYOUT_OPTIONS }), updated_at: HIDDEN,
    },
  },
  club_page_actions: {
    label: "Lapas poga", short: "Poga", gender: "f", isPart: true,
    fields: {
      ...SERVICE, club_page_id: owner("Kluba lapa"), label: text("Pogas teksts"), href: text("Saite"),
      style: text("Izskats", { options: BUTTON_STYLE_OPTIONS, keepDefault: true }), new_tab: flag("Atvērt jaunā cilnē"), position: place,
    },
  },
  partners: {
    label: "Partneris", gender: "m",
    fields: {
      ...SERVICE, name: text("Nosaukums"), photo_id: photo("Logotips"), size: text("Izmērs", { options: PARTNER_SIZE_OPTIONS, keepDefault: true }),
      needs_white: flag("Balts uz tumša fona", { keepDefault: true }), website_url: text("Saite"),
    },
  },
  site_settings: {
    label: "Iestatījumi", gender: "mp",
    fields: {
      id: HIDDEN, updated_at: HIDDEN,
      legal_name: text("Biedrības nosaukums"), legal_address: text("Juridiskā adrese"), reg_nr: text("Reģistrācijas numurs"),
      bank_name: text("Bankas nosaukums"), bank_account: text("Konta numurs"), bank_code: text("Kods"),
      stadium_address: text("Stadiona adrese"), phone: text("Tālrunis"), email: text("E-pasts"),
      // The header links have no field in the settings form.
      header_tv_name: text("Augšējās joslas TV saites nosaukums"), header_tv_url: text("Augšējās joslas TV saite"),
      header_join_name: text("Augšējās joslas pieteikšanās saites nosaukums"), header_join_url: text("Augšējās joslas pieteikšanās saite"),
      header_federation_name: text("Augšējās joslas federācijas saites nosaukums"), header_federation_url: text("Augšējās joslas federācijas saite"),
    },
  },
  polls: { label: "Aptauja", gender: "f", fields: { ...SERVICE, question: text("Jautājums") } },
  poll_options: {
    label: "Aptaujas atbilde", short: "Atbilde", gender: "f", isPart: true,
    fields: { ...SERVICE, poll_id: owner("Aptauja"), label: text("Atbilde"), votes: text("Balsis") },
  },
};

/** The table's name for headings and the journal's «Tabula» filter. */
export function journalTableLabel(table: string): string {
  if (table === MIGRATION_TABLE) return "Datubāze";
  return TABLE_WORDS[table]?.label ?? CLICK_WORDS[table]?.label ?? table;
}
