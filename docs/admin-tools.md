# Admin tools

## Diagnostics («Diagnostika», `/admin/diagnostika`, owner only)

One button downloads a zip with a masked copy of the database (`app.db`) and its description (`MANIFEST.md`,
`manifest.json`: tables, latest loads, open questions, a summary of requests). Removed from the copy: login-attempt
counters, users' logins, names, e-mails and password hashes, the club's contact address, mail server error texts and
tables the schema does not know. **Players' names and birthdates stay** (children's personal data): do not pass the file
on. A database over 200 MB is refused. Code: `src/lib/diagnostics/`.

## Change journal («Žurnāls», `/admin/zurnals`, every admin)

Every change of club data and every click on the sync, newest first, 200 at a time. Filters: table and record, who
(an admin, the sync or one of its connections, the system) and period; a filtered view has its own address. Code:
`src/lib/admin-journal.ts`. Sign-ins and sign-outs, changes of admin users and the sign-in attempt counters are not in it.

## Unused photos («Neizmantotie foto», `/admin/foto`, owner only)

Lists photo records that nothing refers to and files under the uploads folder that the database does not know, and
lets the owner delete them (the rules, such as files older than an hour, are in `docs/hosting.md`, "Space"). Code:
`src/app/admin/(protected)/foto/`.

## Style page («Stils», `/admin/stils`, owner only)

A catalog of the site's look drawn by its own code with invented data; it reads and writes nothing. It opens with
«Mūsu stils» (the few colours, the two fonts and the five kinds of text), then one entry for each distinct element:
buttons, fields, tables, cards, badges, notices and the public parts. The full lists a developer needs (every colour
name, icons, weights, dividers) are in the closed block «Tehniskais saraksts» at the end. A change of look goes
there in the same change. Three tests keep it honest (`npm test`):

- `style-guide.test.ts`: every component of `src/components` is shown or listed with a reason in `coverage.ts`; every
  icon in use is shown, and every text size, font weight and spacing step in use is in the allowed lists of
  `coverage.ts` (these are not drawn on the page).
- `style-guide-colours.test.ts`: colours have names, one name is one colour, on every screen. The names live once, in
  `:root` of `src/app/globals.css` (with a `--color-…` entry for Tailwind) and are listed in `colour-names.ts`, which
  the page draws; the admin theme repaints no class; the few colours code cannot take from a name are in
  `src/lib/colours.ts` and equal to the names; and no file writes a colour value or takes a class of the default
  Tailwind palette (`bg-slate-400`, `text-red-600`): use a name, or add one to the three places above.
- `style-guide-sizes.test.ts`: the shared control heights (`--control-sm` 28 px, `--control-md` 36 px in `:root`, used by the shared admin rules) are
  the agreed ones and no admin control grows on a narrow screen.
- `style-guide-sizes-text.test.ts`: big text sizes are named `text-display-<px>`, defined once in `globals.css` and
  listed in `src/lib/sizes.ts` (the style page draws them); no class writes a text size as a loose `text-[Npx]`
  (three relative sizes are the exception), and `cn()` (`src/lib/utils.ts`) knows the names, so a size and a colour on
  one element do not cancel each other. The heights of buttons, fields and round buttons are the four
  `control-sm|md|lg|xl` (28, 36, 40, 48 px; `h-control-md`, `size-control-lg`): no control takes `h-9`, `size-11` and the
  like.

All of them lie beside the page in `src/app/admin/(protected)/stils/`.

## Statistics («Statistika», `/admin/statistika`, every admin)

Figures are counted from the stored protocols; nothing is stored. Only normal and technical games count, friendlies stay out of the totals, and a technical result adds no invented goals.

- **The season page** (`/admin/statistika`): choose a sport and a season; each entry (team in a championship) has a tile, and below them one table with every player's season total. A row unfolds into the player's figures per championship. A «mājaslapā» mark shows the season the public site shows. Minutes the protocol does not give are left out of the sum and said so («20 no 32 sp.»).
- **One entry** (`/admin/cempionati/pieteikums/<id>/statistika`): the players' table with the team's leaders and officials and a player's games by number.
- **Data completeness** («Datu pilnīgums», `/admin/cempionati/dati`, linked from the season page and from «Čempionāti»): per entry, how many games have lineups, starters, substitutions and assists.
- **A player** (`/admin/speletaji/<id>`, tab «Statistika»): all their entries by sport.
- The CSV downloads of these pages are for the owner only.

A game that LFF decided by a committee decision (no protocol, only «LFF DK Lēmums Nr. …») is offered to the admin as «Tehniskais rezultāts» under «Ielāde» → «Ieteikumi»; it is never set by the load itself. A game's «Avoti» tab has «Nolasīt protokolu vēlreiz» to ask the next load to read a saved protocol again; it only proposes differences.

## Game page (`/speles/<id>`, opened from the admin)

One game: the score, «Spēles gaita» (the protocol lines in the admin's order, with the score after each goal) and «Spēles protokols» (both lineups and coaches). Parts the protocol lacks are left out. The list of games (`/admin/speles`) and a game's card link to it. Cancelled, postponed and technical games open too, marked.

The page is hidden, not protected: anyone with the address can open it, without signing in, and it names every person in the protocol, hidden people too. Nothing on the site links to it, it is not in the sitemap or the site search, and it asks search engines not to index it (`noindex`). `robots.txt` does not forbid it, so that crawlers can read that request.

## Photo upload window

A photo chosen in a single-photo field opens a window: a crop frame (or «Izmantot kā ir», the whole picture), then
the result exactly as it will be saved. Photos added to a gallery or a page (one or several) are each prepared "as is"
without the window; «Izgriezt» on one opens it. The browser makes the file, never enlarging the picture:

| Kind | Longest side | Frame |
| --- | --- | --- |
| wide (covers, galleries, pages, team photo) | 2280 px | free |
| person | 1400 px | 4:5 |
| logo | 512 px | free |

It is a PNG when some pixel is see-through, otherwise a JPEG (quality 0.85). The re-encoded file carries no metadata
of the original. The server takes
JPEG, PNG or WebP up to 5 MB and removes shooting places from every upload itself (`src/lib/photo-location.mjs`).
Code: `src/lib/upload-image.ts`, `src/lib/upload-image-browser.ts`, `src/components/admin/image-upload.tsx`.
