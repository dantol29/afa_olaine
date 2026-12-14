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
`src/lib/admin-journal.ts`.

## Style page («Stils», `/admin/stils`, owner only)

Colours, type and shared components drawn by the site's own code with invented data; it reads and writes nothing. A
change of look goes there in the same change. Two tests keep it complete (`npm test`):

- `style-guide.test.ts`: every component of `src/components` is shown or listed with a reason in `coverage.ts`; every
  text size, font weight, spacing step, icon and colour variable in use is listed or shown.
- `style-guide-sizes.test.ts`: every size of an admin control has a sample in `sizes-data.ts` (or a reason), samples
  still match the code, and the shared control heights are the agreed ones.

Both lie beside the page in `src/app/admin/(protected)/stils/`.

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
