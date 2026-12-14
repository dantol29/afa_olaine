# Hosting: how AFA Olaine and FK Olaine run on the cPanel account

Both sites run on one cPanel account as Node.js applications (CloudLinux "Setup Node.js App", Phusion Passenger,
`server.js` → `next start`). This is AFA's copy; FK keeps its own, and facts about the shared server (limits, paths)
are corrected in both. Paths are relative to the account's home folder (`~`). Facts marked *checked* were
seen on the server on the date given; values of secrets are never written here.

## Where things are

| | AFA Olaine | FK Olaine |
| --- | --- | --- |
| Application folder (the code the site runs from, a git checkout of `main`) | `~/repositories/afa_olaine` | `~/repositories/fk_olaine_code` |
| Node.js environment (Node 24) | `~/nodevenv/repositories/afa_olaine/24` | `~/nodevenv/repositories/fk_olaine_code/24` |
| Database (`TURSO_DATABASE_URL`) | `~/afa_olaine-data/app.db` | `~/fk_olaine-data/app.db` |
| Database copies and photo archives (AFA: `scripts/db-ops.mjs`; FK: its `scripts/backup-db.sh`) | `~/afa_olaine-backups` | `~/fk_olaine-backups` |
| Uploaded photos (`UPLOADS_DIR=public/uploads`) | `~/repositories/afa_olaine/public/uploads` | `~/repositories/fk_olaine_code/public/uploads` |
| Build logs (`npm run build:hosting`) | `~/build-<date>-<time>.log` | same |
| Application log (Passenger) | `~/logs/afa_passenger.log` | not located yet |
| Request log (Apache) | `~/access-logs/afaolaine.lv-ssl_log` | `~/access-logs/fkolaine.com.afaolaine.lv-ssl_log` |

- *Checked 2026-11-23:* FK is deployed from the terminal in `~/repositories/fk_olaine_code`. The cPanel Git copy
  `~/repositories/fk_olaine` is empty and not used; `.cpanel.yml` describes that unused route.
- *Checked 2026-11-24:* on the FK server copy `package-lock.json` is modified locally (dependency installs on the
  host); it is stashed before `git pull` only when the pull touches it. Untracked leftovers (`--get`,
  `--data-urlencode`, `node_modules.backup/`) are harmless.
- *Checked 2026-11-23:* the uploaded photos are ordinary folders inside the application folders (not links). They are
  untracked by git, so `git pull` leaves them alone, but never run `git clean -fdx` or an rsync with `--delete` over an
  application folder. The copy sets (see "Backups") archive them.
- *Checked 2026-12-09:* the AFA test site (test.afaolaine.lv) runs from `~/repositories/afa_olaine_test` with the
  database `~/afa_olaine_test-data/app.db`, `UPLOADS_DIR=public/uploads` and Production mode; its copies go to
  `~/afa_olaine_test-backups`. A running site shows in `ps -u "$USER" -o args=` as
  `Passenger NodeApp: <application folder>`.
- The two sites share no data at run time: neither reads the other's calendar or database. Only the database schema
  package (`@olaine/database`) is shared.

## Account limits

*Checked 2026-12-09* in cPanel → **Resource Usage** (the host raised the limits; the earlier ones are in brackets).
Both sites, the build and everything else on the account share:

- **memory: 3 GB** in total (was 2 GB). Each site's Passenger process takes about 270–290 MB;
- **CPU: 200%**, two cores (was one). A build still slows the other site down meanwhile;
- **files (inodes): 800,000** (was 250,000). About 235,000 were used on 2026-11-24, measured under the old limit. Most
  are in `~/nodevenv` (both sites' packages), `~/public_html`, `~/repositories/fk_olaine_code` (mostly
  `node_modules.backup/`) and the npm cache `~/.npm`;
- processes 750, entry processes 150, disk I/O 10 MB/s (was 5 MB/s).

"Faults" in Resource Usage mark the hours when a limit was hit. Each site runs as **one** Passenger process
(`ps -u "$USER" -o pid,etime,rss,args`); Passenger stops it after a while without visitors and starts it again on
the next request, which then takes a few seconds longer.

## Settings (environment variables)

Set only in **Setup Node.js App** of each site. There are no `.env` files in the application folders (*checked*).

- Both sites: `ADMIN_PASSWORD`, `CRON_SECRET`, `NODE_AUTH_TOKEN`, `SESSION_SECRET`, `SITE_URL`, `SMTP_HOST`,
  `SMTP_PASSWORD`, `SMTP_PORT`, `SMTP_USER`, `TURSO_DATABASE_URL`, `UPLOADS_DIR`. FK also sets `NODE_ENV=production`.
  From database 1.0.0 AFA also needs `NOTIFY_EMAIL`: the address of the sync's technical letters (without it none
  are sent).
- `ADMIN_PASSWORD`: from database 1.0.0 AFA no longer reads it (each person has an own login, see `docs/admin-users.md`);
  FK still does. On the old AFA production the variable stays in the settings until the switch and any rollback are
  over: the previous release cannot be signed in to without it.
- `SESSION_SECRET` signs the admin sessions and the login-attempt counters; AFA's test and production sites must have
  different values. Changing it signs everybody out.
- `SHARED_CALENDAR_SECRET` (both) and `AFA_CALENDAR_URL` (FK) are left over from the calendar exchange between the
  sites, which was removed in November 2026. No code reads them; they can be deleted from the settings.
- `SITE_ADMIN_ONLY=1` (AFA, from the new database version on): "admin only" maintenance mode. Only a signed-in admin
  sees the site (public pages, photos, calendar, admin area). A guest gets a plain 503 "Apkope" page everywhere except
  the login page; `/api/cron/*` answers 503 for everyone, so scheduled jobs do nothing. Checked before the database is
  opened. To turn it on, add the variable and restart the application; to turn it off, delete it and restart. Any
  other value leaves the mode off. For complete silence (no admin either), stop the application instead.
  *Checked 2026-12-09 on the test site:* with the flag a guest gets 503 "Apkope" (`no-store`, `retry-after: 600`) on
  pages, `/api/calendar`, photos and `/sitemap.xml`; `POST /api/cron/sync-fixtures` gets 503; the login page loads with
  its styles; a signed-in admin sees the site and saves in the admin area. Removing the variable and restarting opens
  the site again.

### A stopped application

*Checked 2026-12-09 on the test site* (Setup Node.js App → Stop App):

- Apache no longer passes requests to the application and serves the subdomain's document folder instead: `/` answers
  200 with a directory listing ("Index of /", only `cgi-bin/`), every other address — pages, login, admin, API, photos,
  `/api/cron/*` — 404. Visitors see no maintenance page; scheduled jobs reach nothing.
- The database is not touched: its time, size, hash and the background-job status rows stayed the same.
- The Node process is not ended at once: `Passenger NodeApp: <application folder>` stayed in `ps` for several minutes
  (still there 3 minutes after the last start, gone after about 12) until Passenger closed it as idle. While it is
  listed, `db-ops.mjs install` refuses; wait and check with
  `ps -u "$USER" -o pid,etime,args | grep 'Passenger NodeApp' | grep -v grep`.

## How terminal commands see the settings

`node` and `npm` in an activated environment are CloudLinux wrappers (`~/nodevenv/.../bin/node` → a wrapper that runs
`set_env_vars.py nodejs`, then the real Node). *Checked:*

- the shell does not see the settings: `echo $TURSO_DATABASE_URL` prints nothing;
- every `node`/`npm` run does: `node -e 'console.log(process.env.TURSO_DATABASE_URL)'` prints the site's database.
  So `npm run build:hosting`, `npm run db:migrate` and any `node` script get the site's settings automatically;
- the wrapper also sets `CL_APP_ROOT` (the activated application, relative to the home folder, e.g.
  `repositories/afa_olaine`), `CL_VIRTUAL_ENV` (e.g. `~/nodevenv/repositories/afa_olaine/24`) and `CL_NODEHOME`. Node gets
  `NODE_ENV=production` for both sites;
- a setting given on the command line does not reach Node: `TURSO_DATABASE_URL=file:/other.db node …` still gets the
  application's database (*checked* 2026-12-09), because the wrapper sets the application's values over it;
- the settings come from **the activated environment, not the current folder**. After
  `source ~/nodevenv/repositories/fk_olaine_code/24/bin/activate` and `cd ~/repositories/afa_olaine`, Node gets FK's
  settings, so an AFA migration would change FK's database. The prompt shows the active environment, e.g.
  `[repositories/fk_olaine_code (24)]`. A new or reconnected terminal has no environment active.

`scripts/check-hosting-env.mjs` (shared) guards against this. `npm run build:hosting` and `npm run db:migrate` run it
first; on the host it stops when no environment or another site's environment is active, or when the database is not
an absolute path, and prints the database it will use. Run it alone with `node scripts/check-hosting-env.mjs`.

Always start a deploy with the site's own environment:

```bash
source ~/nodevenv/repositories/afa_olaine/24/bin/activate && cd ~/repositories/afa_olaine        # AFA Olaine
source ~/nodevenv/repositories/fk_olaine_code/24/bin/activate && cd ~/repositories/fk_olaine_code  # FK Olaine
```

## Building

- Use `npm run build:hosting`, never plain `npm run build`, on the host (`scripts/build-hosting.mjs`, shared). It builds
  in `.build-work`, installs the new `.next` only after success and a clean log, keeps the previous build in
  `.next.previous` (`npm run build:rollback`) and restarts Passenger through `tmp/restart.txt`.
- **One build at a time on the whole account.** Both developers deploy to it, and two builds (or a build while the
  other site is busy) do not fit into the 2 GB. On the host `build:hosting` stops, changing nothing, when another build
  of either site runs (this script or `next build`; it lists them). To look yourself:
  `ps -u "$USER" -o pid,etime,args | grep -E 'build-hosting|next build' | grep -v grep`.
- **Run it in the background**, so a closed or reloaded terminal page does not cut it off, and follow the output:

  ```bash
  nohup npm run build:hosting > ~/deploy-<site>.out 2>&1 & sleep 2; tail --pid=$! -f ~/deploy-<site>.out
  ```

  The output stops by itself when the build ends (`--pid`); Ctrl+C stops only the output, not the build;
  `tail -40 ~/deploy-<site>.out` shows the result later.
- **Memory settings.** Both sites' `next.config.ts` use the same low-memory profile (`cpus: 1`,
  `webpackMemoryOptimizations`, `webpackBuildWorker`, `staticGenerationMaxConcurrency: 1`,
  `staticGenerationMinPagesPerWorker: 50`) and turn Webpack's filesystem cache off when `NEXT_LOW_MEMORY_BUILD=1`, which
  `build-hosting.mjs` sets together with a 512 MB heap per compiler process (`BUILD_HEAP_MB`). *Checked 2026-11-24:*
  AFA's build without this profile, with and without a reused cache, was killed (`Next.js build worker exited with
  code: null and signal: SIGKILL`) while FK was running; with it, it passed. A `SIGKILL` therefore means memory: check
  that nothing else builds, then try again.
- Build time: every build compiles everything, about 4–5 minutes plus checks (*checked* 2026-11-24 on both sites).
- The build reads the database: pages such as `/sitemap.xml`, `/feed.xml` and the home page are prerendered. Without
  the database the build stops with "no such table" (*checked* on a copy).
- A deploy is confirmed by `.next/BUILD_ID`: a new value with today's time.
- Normal noise in the build output on this host: `GLIBC_2.29 not found` and `invalid ELF header` (the native compiler
  cannot load; Next.js falls back to WASM), "multiple lockfiles" (the separate build copy), "Retrying 1/3…",
  "Retrying 2/3…" and `write EPIPE` (a build worker hit the account's limits and was retried).
- Before building it stops, changing nothing, when the shared database package is not installed in the version
  `package.json` pins (run `npm install`) or, on the host, when the site's newest copy set is older than two hours,
  belongs to another site or was altered (run `node scripts/db-ops.mjs backup --role prod` — `test` on the test site;
  `BUILD_WITHOUT_BACKUP=1 npm run build:hosting` builds anyway). It prints the database, the commit it builds and the
  last copy set.
- Only the database package is checked. *Checked* on 2026-11-24: the host's npm (CloudLinux) ignores
  `package-lock.json`: it installs the newest versions `package.json` allows (AFA had `lucide-react` 1.48.0 against
  1.40.0 in the lockfile, FK built with Next.js 16.3.8) and leaves some dev tools out (`eslint`). The sites always ran
  like that, so comparing every package with the lockfile stopped every build.
- `npm run build:hosting` does not install packages. Install them after `git pull` when `package.json` or
  `package-lock.json` changed (`git diff --stat HEAD@{1} -- package.json package-lock.json` shows it), with
  `npm install` in the terminal (activated environment): the FK developer installs this way, and it worked for both
  sites on 2026-11-23. Do not use `npm ci` (it removes `node_modules` first) or the **Run NPM Install** button in
  Setup Node.js App (it hangs on this host). The database package is built into the site (`transpilePackages`), so
  installing a new one does not affect the running build; a new Next.js or React would, until the new build is
  installed.
- If "Another build or rollback holds .build-work/lock" appears and no build is running (the `ps` command above),
  remove `.build-work/lock`; its `pid` file names the process that took it.
- While one site builds, the other can answer 500 for moments (*seen* 2026-11-24 on AFA during FK's build). Deploy at
  a quiet time, finish and check one site, then start the other.

## Backups

`node scripts/db-ops.mjs` (AFA from database 1.0.0 on; FK keeps its own `scripts/backup-db.sh`) works only with the
folders of the site it runs for. `--role prod` or `--role test` names the site; before writing anything it checks that
the active environment, the database setting, the photos folder and the copies folder all belong to that site, with no
links to other folders, and otherwise refuses. It needs only Node, so it can also run from a release bundle.

- `backup --role prod|test`: a copy set `backup-<UTC date-time>` in the site's copies folder: `app.db` (a consistent
  copy, the live database opened read-only), `uploads.tar.gz` (all photos) and `manifest.json` (the site, the paths,
  sizes and SHA-256 of the database and the copy, the photo inventory). The newest 10 sets are kept. Run it before every
  deploy; `npm run build:hosting` and `npm run db:migrate` accept a set less than two hours old by the time in its
  record, made from this site's database and matching its hashes. Nothing runs it on a schedule.
- `t0|release|return --role …`: the same, as a snapshot that is never rotated or replaced (read-only files). `release`
  and `return` need the application stopped.
- A database copy holds the admin users' password hashes: the copies folder, its sets and their files are readable by
  the hosting account only, and an installed database is `0600`. Keep them that way when copying a set elsewhere.
- `verify <set>`: checks a set against its manifest.
- `install <set> --role … --expect <database SHA-256> --app-stopped`: puts a set in place of the site's database and
  photos (see "Rolling back"). It refuses while the site runs (`ps`), when the hash is not the one printed when the set
  was made, for a set of another site (only prod's `t0-` to the test site and the test site's `release-` to prod are
  allowed) and when a photo with the same name and other content exists. `check-install --role …` tells a finished
  installation from an interrupted one; `npm run db:migrate` waits until it is finished.
- `compare <t0 set> <later set>`: what changed on a site since T0; only what the background jobs write is allowed.

## Scheduled jobs

*Checked* (`crontab -l`): every 6 hours at :15 the LFF fixture sync (`POST /api/cron/sync-fixtures` with
`CRON_SECRET`) runs for each site, logging to `~/cron-sync.log` (FK) and `~/cron-sync_afa_olaine.log` (AFA). The
top-scorer sync is not scheduled. The address takes `POST` only, with `Authorization: Bearer $CRON_SECRET`, and answers at
once: 202 (run started), 409 (a run is going), 503 (database busy). A secret in the address (`?secret=`) is not read; the
cron lines of both sites send the header (checked 2026-12-10). On schema 1.0.0 the AFA run reads only the connections
with "Ielādēt automātiski" ticked.

## Database changes

1. Back up: `node scripts/db-ops.mjs backup --role prod` (prints the set and its database hash).
2. Install packages if `package-lock.json` changed (a new database release always changes it).
3. `npm run db:migrate` (`scripts/db-migrate.mjs`). It first prints the installed `@olaine/database` version, then
   checks the environment, a fresh copy set and a finished snapshot installation, then runs the package's standard
   migration and its "schema is clean" checks:
   - a database already on schema 1.0.0 is checked and left unchanged (safe to repeat);
   - an old 0.1.x database is refused unchanged: it has to be translated to 1.0.0 first (`npm run build:translate`,
     `scripts/translate/cli.mjs`); the migration never converts it;
   - an empty database, or none at the configured path, is refused unless the command is
     `npm run db:migrate -- --new-install` (libSQL would otherwise create an empty file at a mistyped path). On the host
     the copy-set check still applies, so a missing database cannot be created this way: a new site gets its database
     by a snapshot installation;
   - anything else is refused unchanged.
   The schema is created only by the package: there is no `drizzle-kit push` and no table the site creates itself.
4. Build as above. Between the migration and the new build the old build runs on the migrated database, so pages that
   read a changed table may fail for those minutes: deploy at a quiet time.

## Rolling back

`npm run build:hosting` prints these steps after every build, with the real commit and backup filled in; `npm run
build:rollback` prints the database step again.

- **Build**, in seconds: `npm run build:rollback` swaps `.next` and `.next.previous`. It does not touch the database or
  the packages.
- **Database**, only when the deploy ran `db:migrate` (an old build cannot read a migrated database): stop the app in
  Setup Node.js App, run the `db-ops.mjs install … --app-stopped` command the build printed (it removes the newer
  `-journal`/`-wal`/`-shm` files before putting the copy in place, so SQLite does not replay them onto it), start the
  app.
- **Code and packages together**: `git checkout <commit before the deploy> && npm install && npm run build:hosting`
  (the build prints that commit; `git reflog` shows it too), and later `git checkout main`.

## When the site misbehaves

Where to look:

- **Requests with time and status:** `~/access-logs/<domain>-ssl_log` (table above). For example, everything one
  address sent around a time:
  `grep -h '<IP>' ~/access-logs/afaolaine.lv* | awk '$4 >= "[24/Nov/2026:12:58:30" && $4 <= "[24/Nov/2026:12:59:30"'`.
- **Refusals by the web server:** cPanel → **Errors**.
- **Limits hit:** cPanel → **Resource Usage** (faults per hour).
- **The application's own errors:** the Passenger log (table above). Its lines have no time. Harmless repeats there:
  `The Server Reference ID did not match the expected format` (bots probing Next.js sites for an old vulnerability),
  `failed to get redirect response … fetch failed` (after an admin save the app cannot call itself on this host; the
  browser then loads the page itself). `The client reference manifest … does not exist`, `500.html ENOENT` and
  `i[a] is not a function` come from requests served while a new build was being installed.
- To tell the site from the visitor's connection, request the page from the server itself
  (`curl -s -o /dev/null -w "%{http_code}\n" https://<domain>/`) while it fails in the browser.

### "404 This page could not be found" for everything, for about 30 seconds

*Checked 2026-11-24 on AFA.* The host's flood protection refuses every request from an address that sent too many
in a short time, for about 30 seconds (cPanel → Errors: `client denied by server configuration`). Apache's error page
for that refusal, `/403.shtml`, is passed to the Next.js app, which has no such page and answers 404. Signs: the page
source of the 404 contains `"403.shtml"`; the same page requested from the server answers 200; everyone behind the
same address sees the 404 at once, including on the public pages.

The trigger was the admin: Next.js prefetches every visible link and does it again after each save, so one save sent
about 40 requests within a second, and three or four saves in a row got the address blocked. Admin links therefore
never prefetch: each site has `AdminLink` (`src/components/admin/admin-link.tsx`, `next/link` with `prefetch={false}`),
and a test keeps admin code off plain `next/link`. The public pages still prefetch; no visitor has reported a block.

## Disk

*Checked 2026-11-23:* the shared volume has about 214 GB free (79% used); the account's home folder takes 29 GB. The
limit that matters is the number of files (see "Account limits").
