// What the style page covers. style-guide.test.ts fails when a component, a colour variable, a text size, a weight,
// a spacing step or an icon is in the site and neither shown nor, for a component, listed here with a reason.

/** Components of src/components that are not drawn on the page, by their path there. */
export const SKIPPED_COMPONENTS: Record<string, string> = {
  "academy-content.tsx": "Vesels lapas saturs (akadēmijas komandas), nevis atsevišķs elements.",
  "admin/admin-login-view.tsx": "Vesels pieteikšanās ekrāns.",
  "admin/admin-schedule-rows.tsx": "Tikai tabulas rindu loģika; izskats ir tabulas paraugā.",
  "admin/admin-sidebar.tsx": "Admin izvēlne: tā ir redzama ap šo lapu.",
  "admin/article-preview.tsx": "Priekšskatījuma poga, kas lasa datubāzi.",
  "admin/club-page-preview.tsx": "Priekšskatījuma poga, kas lasa datubāzi.",
  "admin/confirmed-form.tsx": "Veidlapas saglabāšanas loģika; logs ir apstiprinājuma paraugā.",
  "admin/event-preview.tsx": "Priekšskatījuma poga, kas lasa datubāzi.",
  "admin/list-order.tsx": "Secības saglabāšana; bultiņas un numurs ir secības paraugā.",
  "admin/merge-form.tsx": "Apvienošanas veidlapa ar servera darbībām.",
  "admin/page-actions-editor.tsx": "Kluba lapas pogu redaktors: lauki un pogas ir augstāk.",
  "admin/page-photos-editor.tsx": "Kluba lapas foto redaktors, augšupielādē failus.",
  "admin/page-preview.tsx": "Priekšskatījuma logs, kas lasa datubāzi.",
  "admin/planned-booking.tsx": "Tikai datu nodošana starp laukiem, bez izskata.",
  "admin/record-card.tsx": "Ieraksta kartītes ietvars; lasa vēsturi no datubāzes.",
  "admin/record-history.tsx": "Lasa vēsturi no datubāzes.",
  "admin/sync/goals-compare-button.tsx": "Salīdzinājums, ko aprēķina serveris.",
  "admin/sync/player-search-box.tsx": "Ielādes jautājuma daļa (spēlētāja meklēšana).",
  "admin/sync/proposal-inputs.tsx": "Ielādes jautājumu atbilžu lauki, atkarīgi no jautājuma datiem.",
  "admin/sync/proposals-board.tsx": "Vesels ielādes jautājumu ekrāns.",
  "admin/sync/protocol-diff.tsx": "Protokola atšķirības no ielādes datiem.",
  "admin/sync/question-list.tsx": "Ielādes jautājumu saraksts ar servera darbībām.",
  "admin/sync/question-row.tsx": "Ielādes jautājuma rinda ar servera darbībām.",
  "admin/sync/run-all-button.tsx": "Palaiž ielādi; izskats ir pogu paraugos.",
  "admin/sync/run-refresh.tsx": "Tikai lapas pārlāde, bez izskata.",
  "admin/sync/source-check.tsx": "Vesels avota pārbaudes ekrāns.",
  "admin/sync/stats-panel.tsx": "Ielādes statistika no datubāzes.",
  "admin/sync/waiting-games-block.tsx": "Gaidošās spēles no datubāzes.",
  "admin/unsaved-changes.tsx": "Brīdinājums pirms aiziešanas; izskats ir apstiprinājuma logā.",
  "admin/venue-load.tsx": "Lasa vietas noslodzi no datubāzes.",
  "afa-olaine-tv-rail.tsx": "Ielādē YouTube video.",
  "afa-olaine-tv-section.tsx": "Lasa datubāzi un ielādē YouTube.",
  "article-hero-image.tsx": "Raksta virsbildes attēls pa visu platumu.",
  "article-page-content.tsx": "Vesela raksta lapa.",
  "article-view.tsx": "Vesela raksta lapa.",
  "breadcrumb-data.tsx": "Neredzami dati meklētājiem.",
  "club-page-content.tsx": "Vesela kluba lapa.",
  "club-page-gallery.tsx": "Kluba lapas galerija pa visu platumu.",
  "contact-page-content.tsx": "Vesela kontaktu lapa.",
  "event-page-content.tsx": "Vesela pasākuma lapa.",
  "event-view.tsx": "Vesela pasākuma lapa.",
  "full-width-gallery.tsx": "Karuseļa mehānisms, bez sava izskata.",
  "games-tabs.tsx": "Spēļu saraksta ekrāns ar filtriem; kartītes ir augstāk.",
  "header-custom-links.tsx": "Saites galvenē, kas ved uz publiskām lapām.",
  "inner-page-hero.tsx": "Liela lapas galva ar saiti uz sākumlapu, ko pārlūks ielādētu iepriekš.",
  "league-standings-rail.tsx": "Turnīra tabulu karuselis no LFF datiem.",
  "league-standings-section.tsx": "Lasa datubāzi.",
  "player-profile-content.tsx": "Vesela spēlētāja lapa.",
  "public-calendar.tsx": "Vesels kalendāra ekrāns.",
  "related-articles.tsx": "Raksta lapas beigu bloks pa visu platumu; kartītes ir kā ziņu kartītēs.",
  "site-ending-content.tsx": "Lapas apakša ar saitēm, ko pārlūks ielādētu iepriekš.",
  "site-ending.tsx": "Lasa datubāzi.",
  "site-footer.tsx": "Lasa datubāzi.",
  "site-header.tsx": "Lapas galva ar saitēm, ko pārlūks ielādētu iepriekš.",
  "site-hero.tsx": "Sākumlapas lielā galva ar saitēm.",
  "site-nav-link.tsx": "Galvenes saite, ko pārlūks ielādētu iepriekš.",
  "sponsors-ticker.tsx": "Lasa datubāzi.",
  "structured-data.tsx": "Neredzami dati meklētājiem.",
  "team-page-content.tsx": "Vesela komandas lapa.",
  "team-roster-rail.tsx": "Sastāva karuselis pa visu platumu.",
  "team-section.tsx": "Lasa datubāzi.",
  "tiktok-videos-rail.tsx": "Ielādē TikTok video.",
  "ui/select.tsx": "Izvēlnes pamats; vietnē tas vienmēr ir ar savu noformējumu, kas redzams komandas filtrā.",
  "upcoming-games-section.tsx": "Lasa datubāzi.",
  "week-calendar.tsx": "Vesels nedēļas kalendāra ekrāns.",
};

/** Colour variables of globals.css, by the block that defines them. */
export const ROOT_VARIABLES = [
  "--club-red", "--club-red-dark", "--club-navy", "--club-navy-light", "--club-gray-light", "--club-muted",
  "--site-ink", "--site-panel", "--site-red", "--site-red-dark", "--background", "--foreground", "--card",
  "--card-foreground", "--popover", "--popover-foreground", "--primary", "--primary-foreground", "--secondary",
  "--secondary-foreground", "--muted", "--muted-foreground", "--accent", "--accent-foreground", "--destructive",
  "--border", "--input", "--ring", "--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5", "--radius",
  "--sidebar", "--sidebar-foreground", "--sidebar-primary", "--sidebar-primary-foreground", "--sidebar-accent",
  "--sidebar-accent-foreground", "--sidebar-border", "--sidebar-ring",
];
export const ADMIN_VARIABLES = ["--club-red", "--club-red-dark", "--club-navy", "--club-gray-light", "--club-muted"];

/** Classes the admin theme paints in its own colours. */
export const ADMIN_BACKGROUNDS = [
  "bg-white", "bg-club-gray-light", "bg-slate-50", "bg-slate-100", "bg-slate-200", "bg-amber-50", "bg-amber-100",
  "bg-amber-50/60", "bg-red-50", "bg-emerald-50", "bg-blue-50", "bg-club-red",
];
export const ADMIN_TEXTS = [
  "text-slate-400", "text-slate-500", "text-slate-600", "text-slate-700", "text-amber-700", "text-red-700",
  "text-emerald-700", "text-blue-700",
];
export const ADMIN_BORDERS = ["border-slate-100", "border-slate-200"];

export const TEXT_SIZES = [
  "text-[10px]", "text-[11px]", "text-[12px]", "text-xs", "text-[13px]", "text-sm", "text-[14px]", "text-[15px]",
  "text-base", "text-[16px]", "text-[17px]", "text-lg", "text-[18px]", "text-xl", "text-[20px]", "text-[21px]",
  "text-[22px]", "text-2xl", "text-[24px]", "text-[25px]", "text-[26px]", "text-[27px]", "text-[28px]",
  "text-[29px]", "text-3xl", "text-[30px]", "text-[32px]", "text-[34px]", "text-[35px]", "text-4xl", "text-[36px]",
  "text-[40px]", "text-[42px]", "text-[44px]", "text-[46px]", "text-5xl", "text-[48px]", "text-[56px]",
  "text-[58px]", "text-6xl", "text-[64px]", "text-[68px]", "text-[72px]", "text-[76px]", "text-[4.75rem]",
  "text-[78px]", "text-[84px]", "text-[88px]", "text-[94px]", "text-8xl", "text-[96px]", "text-[132px]",
  "text-[142px]", "text-[160px]", "text-[210px]",
];
export const FONT_WEIGHTS = ["font-normal", "font-medium", "font-semibold", "font-bold", "font-extrabold"];

/** Steps of Tailwind's spacing scale used by paddings, margins and gaps. */
export const SPACING_STEPS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 64];
