// What the style page covers. style-guide.test.ts fails when a component or an icon is in the site and not shown, a
// colour of globals.css is not in colour-names.ts, or a text size, a weight or a spacing step is in the site and not
// allowed in the lists below (those lists are not drawn on the page). A component may instead be listed here with a
// reason.

import { DISPLAY_SIZES } from "@/lib/sizes";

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
  "game-page-content.tsx": "Vesela spēles lapa; tās daļas ir augstāk («Spēles gaitas rinda», «Spēlētāja rinda protokolā»).",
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

/** Tailwind's own text sizes (with their line heights) and the site's display sizes (lib/sizes.ts). */
export const TEXT_SIZES = [
  "text-xs", "text-sm", "text-base", "text-lg", "text-xl", "text-2xl", "text-3xl", "text-4xl", "text-5xl", "text-6xl", "text-8xl",
  ...DISPLAY_SIZES.map((size) => `text-display-${size}`),
];
export const FONT_WEIGHTS = ["font-normal", "font-medium", "font-semibold", "font-bold", "font-extrabold"];

/** Steps of Tailwind's spacing scale used by paddings, margins and gaps. */
export const SPACING_STEPS = [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 64];
