# AFA Olaine website

The public site of the club AFA Olaine and its admin area: Next.js, a SQLite database and the shared
`@olaine/database` schema package.

## Local development

Use the isolated local setup: its own database with invented data, an admin sign-in, the LFF sync and a mail sink that
delivers nothing. See [docs/local-development.md](docs/local-development.md).

```bash
npm run local:setup   # once
npm run local:dev     # http://localhost:3000
```

## Admin tools

Diagnostics, the change journal, the style page and the photo upload window: [docs/admin-tools.md](docs/admin-tools.md).

## Tests

```bash
npm test
```

Tests use Node's built-in runner (`node:test`) with `tsx`. They live next to the code as `src/**/*.test.ts` (`npm test` also runs `test/*.test.ts` and `scripts/*.test.mjs`);
shared helpers are in `test/` (`test/setup.ts` prepares the environment, `test/db.ts` creates the schema and
inserts test rows). Each test file runs in its own process with a fresh in-memory SQLite database and a
temporary uploads folder, so no running app, dev server or network is needed.

Tests never touch a real database: `test/setup.ts` stops the run if `TURSO_DATABASE_URL` (or another
database URL) in your shell is not a `file:` URL, and always replaces it with an in-memory database.

Run `npm test && npm run lint` before pushing and before building for production.

## Deploying on cPanel

This app is deployed via cPanel's "Setup Node.js App" (Phusion Passenger), running `node server.js` (a small custom server around Next.js) as a persistent process — not a static export or serverless functions. Two things need a place that a redeploy or `git pull` never wipes:

- **Database** (`TURSO_DATABASE_URL`) — a local SQLite file works fine (no Turso account needed) since the process is long-running. Point it at an absolute path in a sibling folder, e.g. `file:/home/youruser/afa_olaine-data/app.db`; the parent directory is created automatically on startup if missing. Leave `TURSO_AUTH_TOKEN` empty. A local file has no built-in replication; copies are made with `scripts/db-ops.mjs`, never by copying the file while the site runs (see "Backups" in [docs/hosting.md](docs/hosting.md)). See `.env.example` for the full comment.
- **Uploaded photos** (`UPLOADS_DIR`) — a folder that a redeploy leaves alone, never one the web server serves by itself (such as `public_html/`): every photo goes through the site, which is what keeps them behind the "admin only" mode. On the host it must be exactly `public/uploads` (a relative path is resolved against the app folder; git does not track it): `scripts/db-ops.mjs` and `build:hosting` refuse any other place. See `.env.example`.

Set both env vars (plus `SESSION_SECRET`, `CRON_SECRET`, `SITE_URL`, and the `SMTP_*` vars below) in the Node.js App's environment variable UI. The schema comes only from the `@olaine/database` package through `npm run db:migrate` (see "Database changes" in `docs/hosting.md`); there is no `drizzle-kit push`. It creates a database only with `npm run db:migrate -- --new-install`. On the host it first requires a fresh copy set of the site's database, so a new site gets its database by a snapshot installation (`docs/hosting.md`), not by this command.

`SITE_URL` should be the real public domain (`https://afaolaine.lv`, no trailing slash) — `robots.txt` and `sitemap.xml` build their absolute links from it.

League logos are set on the championship (**Čempionāti**) and use the existing uploads directory and image limits. The logo in the homepage sponsor strip and the league table belong to the homepage's main championship, chosen by the rule in `src/lib/rules/home-championship.ts`; there is no separate column for it: the button «Padarīt par galveno» on Čempionāti gives the chosen championship `sort_order` 1 and every other none.

### Updating production

Deployment is manual, from the cPanel terminal (there is no automatic deploy hook). `node scripts/deploy-update.mjs --role test|prod`
does the host steps below in order, with checks and stops, and writes one report ("One command for the host steps" in
[docs/hosting.md](docs/hosting.md)); the manual sequence below is the same procedure by hand. The script takes the copy
before `git pull`; by hand, `git pull` comes first only so that the commands of the new version exist.
Before pushing the change you deploy, run `npm test && npm run lint` on your machine (see "Tests").

**Back up the database and the photos first.** `scripts/db-ops.mjs backup --role prod` writes a manual copy set `manual-<UTC date-time>` into `~/afa_olaine-backups`: a consistent copy of the database and `manifest.json` with the hashes; the photos go once each into the folder's photo store. It refuses before writing anything when the active environment, the database or the photos folder belong to another site, and keeps the newest 10 manual sets. It prints the set and its database hash; the build prints the command that restores it. A nightly copy (`nightly`, from cron) keeps 10 nightly and 12 monthly sets besides; they never count as the copy before a deploy. Schedule, place, disk space and restoring: "Backups" and "Rolling back" in [docs/hosting.md](docs/hosting.md).

```sh
source ~/nodevenv/repositories/afa_olaine/24/bin/activate && cd ~/repositories/afa_olaine
git pull
node scripts/db-ops.mjs backup --role prod
```

To roll the data back, follow "Restoring a copy" in [docs/hosting.md](docs/hosting.md): stop the app in **Setup Node.js App**, run the `node scripts/db-ops.mjs install … --app-stopped` command that `npm run build:hosting` printed, check it with `check-install`, and before the site opens for everyone run `node scripts/admin-user.mjs list`: a restored copy also brings back the admin users as they were then, **old passwords included**, so redo the disabled accounts and password changes made since the copy.

Release in this order: locally, then the test site, then production on its own database ("Releasing an update" in
[docs/hosting.md](docs/hosting.md)). Then build and install the update. The build needs `BUILD_HEAP_MB=1536` every time:

```sh
source ~/nodevenv/repositories/afa_olaine/24/bin/activate
cd ~/repositories/afa_olaine
cat .next/BUILD_ID; echo   # the running build, to compare with afterwards
npm install            # only if package.json or package-lock.json changed
npm run db:migrate     # only if the @olaine/database version changed
BUILD_HEAP_MB=1536 nohup npm run build:hosting > ~/deploy-afa.out 2>&1 & sleep 2; tail --pid=$! -f ~/deploy-afa.out   # output ends with the build; it stops if another build runs on the account
cat .next/BUILD_ID; echo; ls -l --time-style=long-iso .next/BUILD_ID .next.previous/BUILD_ID
```

`build:hosting` and `db:migrate` first run `scripts/check-hosting-env.mjs`: on the host they stop if no environment or another site's environment is active (Node gets the settings of the activated environment, not of the current folder) or if the database setting is not a file in the site's own data folder, and print the database they will use. See `docs/hosting.md` for the server layout, the settings and the normal build noise.

`build:hosting` (`scripts/build-hosting.mjs`, the same script FK Olaine uses) keeps the site running while it builds
the new version in a separate copy under `.build-work`. It installs the new build only when the build finished, has a
`BUILD_ID` and its log has no error lines (`no such column`, `no such table`, `SQLITE`, `Error`: a page can fail to
read the database while the build still ends with exit code 0). The output is also written to
`~/build-<date>-<time>.log`. A successful run ends with "Build installed; … Passenger restart requested", a
new `BUILD_ID` with today's time, and the replaced build in `.next.previous`; the app restarts by itself
(`tmp/restart.txt`). If the site still shows the old version after a minute, restart it with ⟳ in
**Setup Node.js App**.

If the build fails, is interrupted or its log has errors, the running site is unchanged: read the log, fix, and run
`BUILD_HEAP_MB=1536 npm run build:hosting` again. Error lines that turn out to be harmless can be accepted with
`BUILD_HEAP_MB=1536 BUILD_ALLOW_LOG_ERRORS=1 npm run build:hosting`. If "Another build or rollback holds
.build-work/lock" appears and no build is running (`ps aux | grep build-hosting`), remove `.build-work/lock`.

To go back to the previous build (code only; restore the database separately, see above):

```sh
npm run build:rollback
```

- **Outgoing email** (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`) — used for notification emails (e.g. the LFF sync alerting an admin that a game needs review). In cPanel: Email Accounts → pick/create a mailbox (e.g. `info@yourdomain.com`) → "Connect Devices" next to it shows the exact host/port to use (typically `mail.yourdomain.com`, port `465` for SSL or `587` for STARTTLS). `SMTP_USER`/`SMTP_PASSWORD` are that mailbox's full address and password. The letters go to `NOTIFY_EMAIL` (a technical address, not the club's public contact); without it none are sent. Leave unset to disable email sending entirely — `src/lib/mailer.ts` just logs a warning and skips it rather than failing whatever triggered the notification.

## Shared database package

The source of truth is the private repository https://github.com/dantol29/olaine-database
(local checkout: ../olaine-database). Each website installs an exact release from
GitHub Packages using the npm alias `@olaine/database` → `@dantol29/database`;
1.0.0 is for this site only, the other site stays on 0.1.x. Tests and the type check use the installed
package. While changing the package, run the tests with `OLAINE_DATABASE_DIR=../olaine-database`.
Do not edit the installed package or maintain a separate schema in either website.

### Installing and deploying

Configure `NODE_AUTH_TOKEN` with a GitHub classic token granting `read:packages`
on your development machine and in the cPanel deployment shell. The committed
`.npmrc` contains only an environment-variable placeholder; never commit a token.
For cPanel, the token must be available to the shell running `npm install`,
not just the running Node application. Run `npm run db:migrate` before building
when the package version changes.

### Releasing a database change

Edit the standalone repository, add any required idempotent migration, bump its
package version, commit, and push a matching `vVERSION` tag. GitHub Actions
publishes the private release using its own `GITHUB_TOKEN`.
Then install that exact release here with
`npm install @olaine/database@npm:@dantol29/database@VERSION --save-exact` and commit
`package.json` and `package-lock.json`. Each site moves to a new release on its own.
Website database schema/client files are only compatibility imports.
