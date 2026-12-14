# Local development

Runs the site on `http://localhost:3000` with hot reload, a working admin,
LFF sync and a local mail sink. Nothing is sent to production: the database is
a local file and emails are printed in the terminal. Application code is unchanged; all wiring lives in
`scripts/local/` and the `local:*` npm scripts.

## First run

```bash
NODE_AUTH_TOKEN=$(gh auth token) npm ci
npm run local:setup
npm run local:dev
```

- `npm ci` needs a GitHub token with `read:packages` for `@olaine/database`.
  The token is only used for the install and is never written to a file.
- `local:setup` creates `.env.local` from `scripts/local/env.local.example` if
  it is missing, then runs `scripts/db-migrate.mjs --new-install` (the same
  standard migration as `npm run db:migrate` on the host, from the installed
  `@olaine/database`; it prints the package version first) and seeds invented
  data. On an empty or missing `./local.db` it creates schema 1.0.0; on a current
  1.0.0 database it changes nothing; a 1.0.0 database that does not match the
  schema and an old 0.1.x database are refused (see "Snapshots"). It is safe to rerun: the seed only fills a database without
  data, so your local edits are kept.
- `local:dev` starts `next dev --webpack` (hot reload) and the mail sink.

Admin: `http://localhost:3000/admin`, the local owner `LOCAL_ADMIN_LOGIN` / `LOCAL_ADMIN_PASSWORD` from
`scripts/local/env.local.example` (or your `.env.local`, if it sets them). `local:setup` adds that owner when it
fills a new database; a rerun never resets the password. The owner adds and resets users on the admin screen
«Lietotāji»; the command `scripts/admin-user.mjs` is for the first owner and for emergencies, for example:

```bash
node scripts/local/run.mjs node scripts/admin-user.mjs list
```

`ADMIN_PASSWORD` is no longer read and can be removed from an older `.env.local`. (On the old production the variable
stays in the hosting settings until the switch and any rollback are over; see `docs/hosting.md`.)

## Data

- Database: `./local.db`. Uploaded photos: `./uploads/`. Both are ignored by
  git and survive restarts.
- `local:setup` seeds with `scripts/local/seed.mjs` the invented club data the
  tests use (`test/dataset.ts`): football and futsal, teams, players, a coach,
  one championship with two of our entries, games, an article, a partner and
  club contacts on reserved example domains. All in one transaction; it is
  skipped when the database already has a sport. Both steps need an installed `@olaine/database` 1.0.0 or later. The photo records point to files
  that do not exist locally, and there is no sync connection, so pages show
  empty images and the sync has nothing to read until you add them.
- To start over, stop the server, delete `local.db`, `uploads/` and `.next/`,
  and run `npm run local:setup` again. Deleting `.next/` clears Next's public
  data cache, which otherwise shows the old data until its next refresh.

## Snapshots

A snapshot is a named copy of `local.db` and `uploads/`, stored in
`.local/snapshots/<name>/` (git-ignored), so a prepared state can be restored
at any time.

```bash
npm run local:snapshot -- save full-demo
npm run local:snapshot -- list
npm run local:snapshot -- restore full-demo
```

- `save` works while the dev server runs and refuses to overwrite an existing
  name (delete the snapshot folder first).
- `restore` replaces `local.db` and `uploads/`, clears `.next/` and refuses to
  run while the dev server is up; stop it first.
- Names may use letters, digits, `-` and `_`. Snapshots hold only the fake
  data you put in the local database; keep real data out of it.
- A snapshot (or `local.db`) saved before the move to schema 1.0.0 has the old
  schema 0.1.x. `local:setup` refuses it unchanged ("translate it first"). Either
  start over (above), or translate a copy of it inside `.local/` with the
  translation command (`npm run build:translate`, then `node
  dist/translate-db.mjs translate --role local --database <copy> --answers <file>
  --report-out <file>`; see `scripts/translate/cli.mjs`) and point
  `TURSO_DATABASE_URL` at the copy.

## Sync

- A connection has one setting, "Ielādēt automātiski" (off for a new one), in its card of the entry under
  **Čempionāti**. The schedule and "Palaist ielādi tagad" read the connections that have it; the others are read only
  by hand. Unticking it closes the connection's open questions and suggestions.
- "Pārbaudīt tagad" (the connection's card, and **Ielāde → Pārbaude**) reads one connection and writes nothing: it
  lists the games read with what saving would do. Protocol pages are not read for the list. "Saglabāt" under it asks
  for confirmation, reads the list again and, only if nothing changed since, runs this one connection (no email).
- "Palaist ielādi tagad" shows which connections it will read, then opens the page of the run, which follows it.
- As the production cron does (`POST /api/cron/sync-fixtures`, answers 202 with the run number; 409 while a run is going, 503 when the database is busy), while `local:dev` is running:

  ```bash
  npm run local:sync
  ```

- Over saved pages instead of the network, on a copy of a database, printing counts only (the run is made twice; the
  second must change nothing). The folder with the saved pages is private and not in this repository:

  ```bash
  AFA_SAMPLES_DIR=<samples folder> npm run sync:samples -- --scratch <empty folder> [--from <database file>]
  ```

  The script writes only to `sync-samples.db` in the scratch folder; `--from` is copied there and never changed (a
  scratch folder that is, or holds, the `--from` file is refused, also through symlinks). Without `AFA_SAMPLES_DIR` it
  skips. It prints counts only and shortens the pipeline's own error logs to a first line and a code; still, keep its
  output private, as other tools' stderr may contain source data.

The sync only reads pages of `lff.lv` and of the Viola hosts listed in `src/lib/sync/registry.ts` (`VIOLA_HOSTS`).

## Email

`SMTP_*` in `.env.local` point to `127.0.0.1:2525`, where `local:dev` runs a
small SMTP server (`scripts/local/mail-sink.mjs`). It accepts every message and
prints sender, recipient, subject and text in the `local:dev` terminal; nothing
is delivered. A load sends one letter when it creates a new question or
suggestion, or when a connection starts a series of errors or is read only in
part for a new reason (`src/lib/sync/run/mail.ts`).

The mail settings can be checked by one test letter, with `local:dev` running:

```bash
node scripts/local/run.mjs node scripts/mail-test.mjs someone@afaolaine.test
```

## Isolation guard

Every `local:*` command goes through `scripts/local/run.mjs`. It loads only
`.env.local` (its values override shell variables) and refuses to run when:

- `.env`, `.env.development*` or `.env.production*` exists in the project root;
- `NODE_ENV` is `production`;
- `TURSO_DATABASE_URL` is not a `file:` URL, or `TURSO_AUTH_TOKEN` is set;
- `SMTP_HOST` is set to anything other than a loopback address;
- `SITE_URL` does not point to localhost.

## Notes

- `next dev` in Next.js 16.3 creates `AGENTS.md` and `CLAUDE.md` in the project
  root. They are generated by Next itself, not by these scripts.
- `npm run build` fails with `Cannot read properties of null (reading
  'useContext')` when the shell exports `NODE_ENV=development`. Build with
  `NODE_ENV=production npm run build -- --webpack`, as the server does.
