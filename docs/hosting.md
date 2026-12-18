# Hosting: how AFA Olaine and FK Olaine run on the cPanel account

Both sites run on one cPanel account as Node.js applications (CloudLinux "Setup Node.js App", Phusion Passenger,
`server.js`, a small custom HTTP server around Next.js, started with `node server.js`). This is AFA's copy; FK keeps its own, and facts about the shared server (limits, paths)
are corrected in both. Paths are relative to the account's home folder (`~`). Facts marked *checked* were
seen on the server on the date given; values of secrets are never written here.

## Where things are

| | AFA Olaine | FK Olaine |
| --- | --- | --- |
| Application folder (the code the site runs from, a git checkout of `main`) | `~/repositories/afa_olaine` | `~/repositories/fk_olaine_code` |
| Node.js environment (Node 24) | `~/nodevenv/repositories/afa_olaine/24` | `~/nodevenv/repositories/fk_olaine_code/24` |
| Database (`TURSO_DATABASE_URL`) | `~/afa_olaine-data/app.db` | `~/fk_olaine-data/app.db` |
| Database copies and their photo store (AFA: `scripts/db-ops.mjs`, see "Backups"; FK: its `scripts/backup-db.sh`) | `~/afa_olaine-backups` | `~/fk_olaine-backups` |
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
  application folder. The copies (see "Backups") keep them in their photo store.
- *Checked 2026-12-09:* the AFA test site (test.afaolaine.lv) runs from `~/repositories/afa_olaine_test` with the
  database `~/afa_olaine_test-data/app.db`, `UPLOADS_DIR=public/uploads` and Production mode; its copies go to
  `~/afa_olaine_test-backups`. A running site shows in `ps -u "$USER" -o args=` as
  `Passenger NodeApp: <application folder>`.
- The two sites share no data at run time: neither reads the other's calendar or database. Only the database schema
  package (`@olaine/database`) is shared.

## Account limits

*Checked 2026-12-09* in cPanel → **Resource Usage** (the host raised the limits; the earlier ones are in brackets).
Both sites, the build and everything else on the account share:

- **memory: 3 GB** in total (the host raised it). Each site's Passenger process takes about 270–290 MB;
- **CPU: 200%**, two cores (was one). A build still slows the other site down meanwhile;
- **files (inodes): 800,000** (was 250,000). About 235,000 were used on 2026-11-24, measured under the old limit. Most
  are in `~/nodevenv` (both sites' packages), `~/repositories/fk_olaine_code` (mostly `node_modules.backup/`) and the
  npm cache `~/.npm`; until 2026-12-15 also in `~/public_html` (see "Account access and old folders");
- processes 750, entry processes 150, disk I/O 10 MB/s (was 5 MB/s).

"Faults" in Resource Usage mark the hours when a limit was hit. Each site runs as **one** Passenger process
(`ps -u "$USER" -o pid,etime,rss,args`); Passenger stops it after a while without visitors and starts it again on
the next request, which then takes a few seconds longer.

## Settings (environment variables)

Set only in **Setup Node.js App** of each site. There are no `.env` files in the application folders (*checked*).

- Both sites: `CRON_SECRET`, `NODE_AUTH_TOKEN`, `SESSION_SECRET`, `SITE_URL`, `SMTP_HOST`,
  `SMTP_PASSWORD`, `SMTP_PORT`, `SMTP_USER`, `TURSO_DATABASE_URL`, `UPLOADS_DIR`. FK also sets `NODE_ENV=production` and `ADMIN_PASSWORD`.
  AFA also needs `NOTIFY_EMAIL`: the address of the sync's technical letters (without it none are sent).
- `UPLOADS_DIR` must be exactly `public/uploads` (inside the application folder). `scripts/db-ops.mjs` refuses `backup`,
  `nightly`, `install` and `photo-location`, and `build:hosting` refuses to build, when it points anywhere else or is
  not set (the default `uploads` is refused too).
- Read but optional: `TZ` (shown in the diagnostics) and `YOUTUBE_API_KEY` (without it the video cards show the last
  values checked by hand).
- `ADMIN_PASSWORD`: only FK reads it. AFA does not (each person has an own login, see `docs/admin-users.md`); it was
  deleted from the settings of AFA's test and production sites on 2026-12-15 (*checked* in the settings list).
- `SMTP_USER` / `SMTP_PASSWORD` of AFA's test and production sites are one and the same mailbox: changing its password
  means changing `SMTP_PASSWORD` in both sites' settings and restarting both. The letters go out from `SMTP_USER`.
- `SESSION_SECRET` signs the admin sessions and the login-attempt counters; AFA's test and production sites must have
  different values. Changing it signs everybody out.
- `SHARED_CALENDAR_SECRET` (both) and `AFA_CALENDAR_URL` (FK) are left over from the calendar exchange between the
  sites, which was removed in November 2026. No code reads them; they can be deleted from the settings.
- `SITE_ADMIN_ONLY=1` (AFA): "admin only" maintenance mode. Only a signed-in admin
  sees the site (public pages, photos, calendar, admin area). A guest gets a plain 503 "Apkope" page on every public
  address; under `/admin` a guest is sent to the login page as usual, and the login page with its files (`/_next/static/*`
  and two images) stays open (`src/proxy.ts`, `src/lib/admin-only.ts`); `/api/cron/*` answers 503 for everyone, so scheduled jobs do nothing. Checked before the database is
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
- The Node process is not ended at once: `Passenger NodeApp: <application folder>` stays in `ps` after Stop App until
  Passenger closes it as idle. *Checked:* on the first test it was gone after about 12 minutes, but later it stayed for
  more than an hour (test site) and on production for over 7 hours after the start, still there 40 minutes after Stop
  App. There is no reliable time to wait. While it is listed, `db-ops.mjs install` refuses; check with
  `ps -u "$USER" -o pid,etime,args | grep '[P]assenger NodeApp: <application folder>$'`. If it does not end, name its exact
  number: `db-ops.mjs install … --app-stopped --lingering-pid <pid>` (test and prod). The install replaces the database
  file; then send that process `kill -TERM <pid>` and check that Passenger started one with another number before
  pressing Start App. *Checked on production 2026-12-11:* the old number was replaced at once, the new process read the
  installed database.
- `pgrep -f` does not find that process (Passenger renames it): use `ps`, as above. An answer `200` alone does not tell a
  stopped site from a running one: read the page's `<title>` ("Index of /" = stopped).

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

`scripts/check-hosting-env.mjs` (shared) guards against this. `npm run build:hosting`, `npm run db:migrate` and
`node scripts/admin-user.mjs` run it first; on the host it stops when no environment or another site's environment is
active, and when the database setting is not a plain `file:/…` (or `file:///…`) path that, with links resolved, lies in
the site's own data folder (`~/afa_olaine-data/` for prod, `~/afa_olaine_test-data/` for the test site; `libsql://`,
`https://` and relative paths are refused there), and prints the database it will use. All three commands refuse with
the same words. It guards these commands only: the running site does not check its setting. It needs only Node (no
`node_modules`), so it also runs right after `git pull`, before `npm install`. Run it alone with
`node scripts/check-hosting-env.mjs`.

Always start a deploy with the site's own environment:

```bash
source ~/nodevenv/repositories/afa_olaine/24/bin/activate && cd ~/repositories/afa_olaine        # AFA Olaine
source ~/nodevenv/repositories/fk_olaine_code/24/bin/activate && cd ~/repositories/fk_olaine_code  # FK Olaine
```

## Mail check

With the site's environment active, one test letter with the site's own settings:

```bash
npm run mail:test -- <address>
```

It prints the server's port and whether the connection is encrypted, never the password, and says whether the letter was
accepted; then check that it arrived. On any port but 465 the connection must switch to encryption (STARTTLS), else
nothing is sent. Only a server named `localhost`, `127.0.0.1` or `::1` may stay unencrypted: nothing crosses a network then.

## Building

- Use `npm run build:hosting`, never plain `npm run build`, on the host (`scripts/build-hosting.mjs`, shared). It builds
  in `.build-work`, installs the new `.next` only after success and a clean log, keeps the previous build in
  `.next.previous` (`npm run build:rollback`) and restarts Passenger through `tmp/restart.txt`.
- **One build at a time on the whole account.** Both developers deploy to it, and two builds (or a build while the
  other site is busy) do not reliably fit into the account's 3 GB. On the host `build:hosting` stops, changing nothing, when another build
  of either site runs (this script or `next build`; it lists them). To look yourself:
  `ps -u "$USER" -o pid,etime,args | grep -E 'build-hosting|next build' | grep -v grep`.
- The build works on a copy of the source in `.build-work/source` that includes the whole `public` folder, so every photo
  in `public/uploads` is copied for the time of the build (disk and files, see "Account limits"). `BUILD_HEAP_MB` takes
  256 to 4096 (512 by default); `BUILD_LOG_DIR` moves the log (the home folder by default).
- **Run it in the background**, so a closed or reloaded terminal page does not cut it off, and follow the output:

  ```bash
  BUILD_HEAP_MB=1536 nohup npm run build:hosting > ~/deploy-<site>.out 2>&1 & sleep 2; tail --pid=$! -f ~/deploy-<site>.out
  ```

  Every hosting build command carries `BUILD_HEAP_MB=1536` (see "Memory settings").

  The output stops by itself when the build ends (`--pid`); Ctrl+C stops only the output, not the build;
  `tail -40 ~/deploy-<site>.out` shows the result later.
- **Memory settings.** Both sites' `next.config.ts` use the same low-memory profile (`cpus: 1`,
  `webpackMemoryOptimizations`, `webpackBuildWorker`, `staticGenerationMaxConcurrency: 1`,
  `staticGenerationMinPagesPerWorker: 50`) and turn Webpack's filesystem cache off when `NEXT_LOW_MEMORY_BUILD=1`, which
  `build-hosting.mjs` sets together with a heap limit per compiler process: `BUILD_HEAP_MB`, 512 MB when not given. That
  is not enough for AFA: always pass `BUILD_HEAP_MB=1536` (enough on both AFA sites, *checked* 2026-12-11). *Checked 2026-11-24:*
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
  `package.json` pins (run `npm install`) or, on the host, when the site's newest manual copy set (not a nightly or
  monthly one) is older than two hours, belongs to another site or was altered (run `node scripts/db-ops.mjs backup --role prod` — `test` on the test site;
  `BUILD_HEAP_MB=1536 BUILD_WITHOUT_BACKUP=1 npm run build:hosting` builds anyway). It prints the database, the commit it builds and the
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

`node scripts/db-ops.mjs` (AFA; FK keeps its own `scripts/backup-db.sh`) works only with the
folders of the site it runs for. `--role prod` or `--role test` names the site; before writing anything it checks that
the active environment, the database setting, the photos folder and the copies folder all belong to that site, with no
links to other folders, and otherwise refuses. It needs only Node (no `node_modules`), so it can also run from a release
bundle and from cron.

### What is kept

Everything lies in the site's copies folder (`~/afa_olaine-backups`, test: `~/afa_olaine_test-backups`):

| Folder | Made by | Kept |
| --- | --- | --- |
| `manual-<UTC date-time>` | `backup --role …`, by hand before every deploy | the newest 10 |
| `nightly-<UTC date-time>` | `nightly --role …`, from cron once a night | the newest 10 |
| `monthly-<UTC date-time>` | the first successful nightly of a month (UTC), automatically | the newest 12 |
| `photo-store/` | every copy above: each photo once, under the SHA-256 of its content | while a kept copy needs it |
| `t0-…`, `release-…`, `return-…` | snapshots for moving a database between the sites | never removed |
| `backup-…` | copies of the old kind (before this version), photos in `uploads.tar.gz` | never removed by this db-ops; the previous one keeps its newest 10 |

- A `manual-`, `nightly-` or `monthly-` set holds `app.db` (a consistent copy, the live database opened read-only) and
  `manifest.json` (the site, the paths, size and SHA-256 of the database and of the copy, and every photo: path, size,
  SHA-256). The photos are in `photo-store/<first two characters>/<SHA-256>`, read-only. A copy adds only photos the
  store does not have yet: the second copy of an unchanged site writes only its database. A cleaned photo with the same
  name is new content, so a new store file; the old one stays as long as an older copy needs it.
- Each queue pushes out only its own oldest set, and only after a new set of that queue is complete. A store file is
  removed only when no kept set refers to it. If a set's record cannot be read, nothing is removed from the store and
  the command ends with code 1, naming the folder.
- The old `backup-` sets keep the photos as they were when the set was made, shooting places included: this db-ops
  never removes them, the owner does by hand. The previous db-ops (used for a rollback and in step 6 of "Restoring a
  copy") keeps only its newest 10 `backup-` sets each time it makes one.
- A copy **counts** only when it is whole: its database passed the integrity check, holds no running load (a
  `sync_runs` row in status `running`; a run started more than an hour ago was cut off and does not count), and the
  photo list, taken **after** the database copy, has every photo the copy's database refers to. Otherwise the command
  says why, removes its own half-written set and touches nothing else. A copy is also refused while the last
  installation did not finish (`check-install`). A set is written under `.partial-<name>` and gets its name only when
  complete; what an interrupted run left is removed by the next run.
- **One lock:** `.lock` in the copies folder. Copies, snapshots, `install`, `verify` of a `manual-`/`nightly-`/
  `monthly-` set and the clean-up of shooting places take it; a second one is refused and names the holder. A lock left
  by a killed run is taken over by the next run, which prints "Took over the lock …", but only when that is certain:
  its record names this machine and process space and a process number that no longer exists (or the server has
  restarted since). Otherwise (another machine or process space, no full record, or a `.lock-breaker` left over) the
  run refuses and prints the path: if `ps -u "$USER" -o pid,args | grep '[d]b-ops'` shows nothing, remove it with
  `rm -r <copies>/.lock`. *Not checked on the server yet:* that cron and the terminal see one process space (if not, a
  lock left by one is not taken over by the other, and the next run says so).
- A database copy holds the admin users' password hashes: the copies folder, its sets and their files are readable by
  the hosting account only, and an installed database is `0600`. Keep them that way when copying a set elsewhere. A
  `manual-`, `nightly-` or `monthly-` set is not complete on its own: its photos are in `photo-store`, so copy the
  whole copies folder, not one set.
- **Run long commands with `nohup`**, like the build: a closed or reloaded terminal page ends a running `backup` or
  `install` at once (*checked locally:* it leaves `.lock` and a `.partial-` set). For example
  `nohup node scripts/db-ops.mjs backup --role prod > ~/db-ops-backup.out 2>&1 & sleep 2; tail --pid=$! -f ~/db-ops-backup.out`.
  After a run that was cut off, the next one takes over its lock (see above) and removes its half-written set.
- **"The store file … is damaged":** every copy that needs that photo refuses until it is dealt with. Move the named
  file out of `photo-store` (do not delete it), then run the copy again: if the photo on the site is unchanged, the copy
  puts it back; `verify` names the older sets that needed the damaged file.

### Commands

- `backup --role prod|test`: a `manual-` set. Run it before every deploy; `npm run build:hosting` and
  `npm run db:migrate` accept the newest **manual** copy (a `manual-` or old `backup-` set, or a snapshot) less than
  two hours old by the time in its record, made from this site's database and matching its hashes. A nightly or
  monthly copy never counts for this, however new. It prints the set and its database hash.
- `nightly --role prod|test`: the same as a `nightly-` set, plus the month's `monthly-` set when the month has none.
- `t0|release|return --role …`: a snapshot in the old format (photos in `uploads.tar.gz`, read-only files, never
  rotated or replaced). `release` and `return` need the application stopped. A `release` needs schema 1.0.0
  (`user_version` 1); `t0` and `return` may also be of the old schema (`user_version` 0), for a rollback.
- `verify <set>`: checks a set against its record; for a set in the store, every photo it needs is read in full and
  checked against its SHA-256 (a damaged store file is named with the photos on it). Any copy (`backup`, `nightly`) checks
  store files it already has by their size only; run `verify` on a copy to check it fully.
- `install <set> --role … --expect <database SHA-256> --app-stopped`: see "Rolling back". It refuses while the site runs
  (`ps`), when the hash is not the one printed when the set was made, for a set of another site (only prod's `t0-` to
  the test site and the test site's `release-` to prod are allowed; a set in the store only on its own site) and when a
  photo with the same name and other content exists. Before replacing anything it checks the whole set, every store
  file by its hash included, and the set's database the same way as a copy: a `release-` set must be `user_version` 1,
  any set of schema 1.0.0 must hold no running load, an old-schema set is installed for a rollback as before. With
  `--lingering-pid` the **live** database must show no running load either. `check-install --role …` tells a finished
  installation from an interrupted one; `npm run db:migrate` waits until it is finished.
- `compare <t0 set> <later set>`: what changed on a site since T0; only what the background jobs write is allowed.

### Schedule (one line per site)

The nightly copy runs from the account's crontab, at a time that does not meet the fixture sync (every 6 hours at :15)
nor the other site's copy: test about 03:30, prod about 04:00 by the server's clock (check with `date` first). The lock
is per site, so the two must not be given the same minute. The lines (each site gets only its own):

```
30 3 * * * cd ~/repositories/afa_olaine_test && ~/nodevenv/repositories/afa_olaine_test/24/bin/node scripts/db-ops.mjs nightly --role test >> ~/db-ops-nightly_afa_olaine_test.log 2>&1
0 4 * * * cd ~/repositories/afa_olaine && ~/nodevenv/repositories/afa_olaine/24/bin/node scripts/db-ops.mjs nightly --role prod >> ~/db-ops-nightly_afa_olaine.log 2>&1
```

*Not checked on the server yet:* that the environment's `node` gives a cron run the site's settings as it does in the
terminal. Before adding the line, run it once by hand the way cron does, without an activated environment (for prod:
`env -i HOME="$HOME" PATH=/usr/bin:/bin sh -c 'cd ~/repositories/afa_olaine && ~/nodevenv/repositories/afa_olaine/24/bin/node scripts/db-ops.mjs nightly --role prod'`);
it makes a real `nightly-` set (and the month's `monthly-`). If it refuses with "needs the environment", the line has
to activate the environment first. Add the line only the safe way (save `crontab -l` to a file, add one line,
`diff`, install, compare): one command once erased the whole crontab, and it holds a secret.

A failed night shows in that log and in the age of the newest `nightly-` set; no letter is sent. Check now and then:
`ls -1d ~/afa_olaine-backups/nightly-* | tail -1`.

### Space

- Disk: `df -h ~` (free space) and `du -sh ~/afa_olaine-backups ~/afa_olaine_test-backups`. The store grows by the
  photos added since the last copy; each set adds one database copy.
- Files (the account's limit is 800,000 inodes, see "Account limits"): every distinct photo is one file in the store
  (the old `backup-` sets were one archive each), plus at most 256 small folders.
  `find ~/afa_olaine-backups | wc -l` counts them.

The owner can delete unused photos in the admin ("Neizmantotie foto"): records nothing refers to, and files under the
uploads folder that the database does not know (images only, older than an hour). That is the one place the running
site deletes saved files. A deleted file is not coming back from the site; only a copy set made before still holds it.
`compare` reports such a removal as a change made by hand, so delete nothing between a `t0-` snapshot and its
`compare`, and
`check-install` run after a deletion reports the deleted files as missing from the installed set.

## Shooting places in old photos

The site removes where a photo was taken from every upload (`src/lib/photo-location.mjs`). Photos uploaded before that
still carry it; `scripts/photo-location.mjs` finds and cleans them with the same function, so a cleaned file is byte for
byte what an upload of it stores now. Addresses stay; only hidden data goes (orientation, date, camera and colour
profile stay). With the site's environment active:

1. `node scripts/photo-location.mjs --role prod` (`test` on the test site): the report, nothing is written. Three groups:
   (a) GPS coordinates in EXIF; (b) the clean-up changes the file, but no coordinates (XMP, IPTC, Photoshop, PNG text,
   damaged or appended data); (c) files it cannot read (not JPEG, PNG or WebP, links, larger than 64 MB), left as they
   are. Files where a work limit dropped whole blocks are named apart.
2. `node scripts/photo-location.mjs --role prod --clean` cleans (a) and (b). Before the first write it needs: the
   newest `backup-` copy of the site made **today by the server's clock** with the previous db-ops (step 6 of
   "Restoring a copy" shows how), intact (`verify`), holding every file about to change with its present content, so each
   original stays in a copy; the lock of the copies folder (no copy or install runs meanwhile); a finished
   installation; at least the largest of those files plus 64 MB free on the disk and 100 free files (the disk's
   figures). Otherwise it refuses and changes nothing. The account's own file quota it does not see: compare the limit in
   cPanel → **Resource Usage** (see "Account limits") with the files in use (`find ~ | wc -l`) before cleaning.
3. Each file is written next to the photo as `.photo-location-cleaning`, flushed, recorded in
   `<copies>/photo-location-<UTC>.jsonl` (path, SHA-256 before, SHA-256 after; the first line names the `backup-` copy
   with the originals), then put in place with one rename. The line is written before the rename, so a file that was
   deleted or changed meanwhile, or cut off by a stop, has a line but was not replaced: the file's own SHA-256 is what
   counts. A cut-off run leaves at most that one temporary file and
   its lock, which the next run removes and takes over; the next run cleans only what is still not clean. After a full
   clean-up the report shows nothing in (a) and (b). There is no "undo": the originals are in that `backup-` copy.
4. Right after it, make the first copy of the new kind (`db-ops.mjs backup`): the photo store then holds the cleaned
   photos. Check one cleaned photo from outside (download it, compare its SHA-256 with the file on the server): no
   cache in between still serves the old file.

## Scheduled jobs

*Checked* (`crontab -l`): every 6 hours at :15 the LFF fixture sync (`POST /api/cron/sync-fixtures` with
`CRON_SECRET`) runs for each site, logging to `~/cron-sync.log` (FK) and `~/cron-sync_afa_olaine.log` (AFA). The
top-scorer sync is not scheduled. The address takes `POST` only, with `Authorization: Bearer $CRON_SECRET`, and answers at
once: 202 (run started), 401 (wrong or missing secret), 409 (a run is going), 503 (database busy). A secret in the address (`?secret=`) is not read; the
cron lines of both sites send the header (checked 2026-12-10). The AFA run reads only the connections
with "Ielādēt automātiski" ticked.

## Releasing an update

Always in this order, each step only after the previous one was accepted:

1. **Locally:** check everything on a copy of the data, including the move from the version production runs now and the
   way back.
2. **Test site:** put a copy of production's database and photos on it (`node scripts/refresh-test-from-prod.mjs`, below), deploy the update there and check it.
3. **Production:** update it with the same checked commands, **on its own database**. Never copy the test database to
   production: what was entered on production meanwhile would be lost, and the test site's trial edits would arrive.

### A copy of production on the test site

`node scripts/refresh-test-from-prod.mjs [--dry-run] [--yes]` (tests in `scripts/refresh-test-from-prod.test.mjs`).
Run it in the **test** site's activated terminal. It refuses to run anywhere else. In order, each step checked:

1. a `t0` snapshot of production (production keeps running and nothing in it changes; it is made in production's own
   environment, not the test site's);
2. finds the test site's one live Passenger process by its exact folder (`ps`; `pgrep` does not find it, Passenger
   renames the process) and names it to `db-ops.mjs install --lingering-pid`;
3. installs the snapshot on the test site (database and photos are replaced; `install` still refuses while a load is
   running in the test database) and runs `check-install`;
4. ends that process with `kill -TERM`; Passenger starts a new one that reads the installed database;
5. asks the test site for its page and accepts only the site's own answer (200, 401, or the closed-site 503 "Apkope");
   Apache's "Index of /" means the app is stopped.

**No Stop App and no Start App.** This is allowed on the test site only: it has one user, who is not using it during the
refresh, and its data can be made again by running the script. A live process could write into the old file for a moment
before it is ended; on production that is not acceptable, so there the stopped application stays required (`install` is
the only step that replaces the database file; an ordinary update does not, which is why production is not stopped for
it). With two or more live processes of the test site the script stops without changing anything: stop the app in Setup
Node.js App and follow "Restoring a copy" below.

If the script stops after the install ("The copy IS installed"), the copy is in place: if the page is "Index of /", press
Start App and check `/` again; do not repeat the install. The report is `~/deploy-logs/<site>-refresh-<UTC time>.log`.
Then update the test site as usual (`deploy-update.mjs --role test [--branch <name>]`).

When giving someone links to check on the test site, do not use record numbers (`/speles/41`): numbers differ between a
local copy and the test site. Give menu paths.

### One command for the host steps

`node scripts/deploy-update.mjs --role test|prod` does the host part of the steps above in order and checks each one
(`scripts/deploy-update.mjs`, tests in `scripts/deploy-update.test.mjs`). Run it in the site's activated terminal
(`source ~/nodevenv/repositories/<site folder>/24/bin/activate && cd ~/repositories/<site folder>`). The first time on
a host the script is not there yet: `git pull` once by hand.

- **`--branch <name>`, the test site only.** To try a work branch on the test site before it is merged: the branch must be
  on `origin`, and the test site's folder must stand on it (switch once by hand: `git fetch origin`, then
  `git checkout <name>`; the old script on the host does not know the option, so that first switch is by hand). The checks, the commits
  "to come" and `git pull --ff-only origin <name>` then follow that branch, and the report says which one. With
  `--role prod` any branch but `main` is refused: production is always updated from `main`. After the merge, put the test
  site back on `main` (`git checkout main`) before its next run without `--branch`.
- **Checks first, nothing changed in the site** (the report file is still written, and `git fetch` runs): the folder belongs to `--role`, Node 24, the site's environment is the active one
  (`check-hosting-env.mjs`), no local changes (Passenger's `tmp/` and a package-lock.json rewritten by the host's npm
  are allowed; the lock file is put back before the pull), branch `main` with no commits that `origin/main` lacks, no other build, at least 500 MB free on the volume, `git fetch`, the pinned
  database package can be downloaded (`NODE_AUTH_TOKEN` is set; `npm view` runs only when the installed version differs from the pinned one), the environment check of
  `check-hosting-env.mjs`, cron lines counted (their text is never read into the report). Any problem refuses the run.
- **Steps, each after `y`** (Enter alone is not an answer; `q` stops, `s` skips a step that is safe to skip: the copy): copy
  (`db-ops.mjs backup`), `git pull --ff-only` (then the script starts itself again with the pulled code,
  `--after-pull`), `npm install` only when the packages do not match `package.json` or `package.json` / the lock file
  changed in the pull, `npm run db:migrate`, `BUILD_HEAP_MB=1536 npm run build:hosting` (detached, with its output in a
  file, so a closed terminal does not cut it), then the checks: new `.next/BUILD_ID`, the newest copy intact, and
  `/`, `/sitemap.xml`, `/feed.xml` answer, with 90 seconds shared by the three addresses (200 on production; 200, 401 or
  503 on the test site, where a 503 counts only if it is the "Apkope" page of the closed site). Without `SITE_URL` the
  pages are not checked, which is only reported. Before `git pull` there is one more step, putting back a
  `package-lock.json` the host's npm rewrote, also after `y`. A failed step offers retry, skip (where safe) or quit.
- `--dry-run` runs only the checks and prints the plan. `--yes` asks nothing but stops at the first failure and never
  retries. Without a terminal it needs `--yes`.
- One update of a site at a time (a lock under `~/deploy-logs/`; a dead process's lock is cleared). The commit the
  packages were last installed for is kept there too, so a run after a closed terminal still installs what changed.
- It never rolls back and never touches the other site. After a failure that came after a step that writes had started,
  it prints the rollback lines ("Rolling back", below) and the report path. Exit code: 0 done (or a dry run complete),
  1 failed or refused, 2 stopped by the person.
- **One report:** `~/deploy-logs/<folder>-<role>-<UTC time>.log` has the commit the site is at (`HEAD`), the commands with
  their complete output, the answers, durations, versions, which of ten fixed settings (list `KNOWN_SETTINGS` in the
  script; never values) are present, the page checks and the result. Beside it lie the build's output
  (`<report>-build.out` and `<report>-build.out.code`) and the update lock (`.lock-<folder>`). Values of settings that look like secrets, `Bearer` headers, GitHub and npm tokens and web-address
  passwords are masked before anything is printed or written. Hand over that file when something went wrong.
- If the terminal closes during the build, the build goes on; wait for it (`ps -u "$USER" -o pid,etime,args | grep -E
  'build-hosting|next build'`), then run the script again: it repeats the cheap steps and builds once more.

## Database changes

1. Back up: `node scripts/db-ops.mjs backup --role prod` (prints the set and its database hash).
2. Install packages if `package-lock.json` changed (a new database release always changes it).
3. `npm run db:migrate` (`scripts/db-migrate.mjs`). It first prints the installed `@olaine/database` version, then
   checks the environment, a fresh copy set and a finished snapshot installation, then runs the package's standard
   migration and its "schema is clean" checks:
   - a database already on the current schema is checked and left unchanged (safe to repeat);
   - a schema 1.0.0 database gets the tables a later package adds, in one transaction (`user_version` stays 1);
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
  the packages: a build rollback keeps the database. Not when this deploy's `npm install` changed Next.js or React (the
  update to database 1.0.0 did): the previous build would run on the new packages. Then roll back code and packages
  together.
- **Added tables** (database package 1.1.0 over 1.0.0) need no restore: the previous build does not read them.
  `npm run build:rollback` is enough. Only to go back to **code and packages** built for database 1.0.0: stop the app in
  Setup Node.js App, run `npm run db:migrate -- --revert-to-1.0.0 --app-stopped` with the new code still checked out (it
  drops the added tables and their rows, which the sync reads again after an update; a process Passenger has not closed
  yet is named with `--lingering-pid`, see "A stopped application"), then check out, install, back up, build and
  **Start App**.
- **Database**, only when `db:migrate` of this deploy changed something an old build cannot read.
  After "nothing was changed" or a refusal that left the file alone, keep the current database. **Restoring a copy loses
  everything entered after it was made**: games, scores, users, loaded data. To restore: check that the copy was made
  before the deploy, stop the app in Setup Node.js App, run the `db-ops.mjs install … --app-stopped` command the build
  printed (it removes the newer `-journal`/`-wal`/`-shm` files before putting the copy in place, so SQLite does not
  replay them onto it). A copy also holds the admin users as they were then, **old passwords and accounts switched off
  since included**: after the install change `SESSION_SECRET` (old sign-ins could work again), run
  `node scripts/admin-user.mjs list` and repeat the resets and switch-offs made since the copy (`docs/admin-users.md`).
  All of this from the terminal, before Start App (or with `SITE_ADMIN_ONLY=1` until it is done).

### Restoring a copy (database and photos)

Any set can be put back the same way: a `manual-`, `nightly-` or `monthly-` set, or an old `backup-` set or snapshot.
`ls ~/afa_olaine-backups` lists them. The database hash for `--expect` is `copy.database.sha256` in the set's
`manifest.json` (not `source.database.sha256`, which is also there):
`node -e 'console.log(require(process.argv[1]).copy.database.sha256)' ~/afa_olaine-backups/<set>/manifest.json`.

1. `node scripts/db-ops.mjs verify <set>`: "Set matches its manifest." Anything else: take another set.
2. Stop the app in Setup Node.js App and check with `ps` that its process is gone (see "A stopped application").
3. `node scripts/db-ops.mjs install <set> --role prod --expect <database SHA-256> --app-stopped` (`test` on the test
   site). It checks the whole set first; then it replaces the database and copies back every photo of the set that is
   missing from `public/uploads`. Photos already there with the same content are kept; one with the same name and other
   content stops it before anything is written (it never overwrites a photo). The photos folder may be empty or
   missing: it is filled from the set.
4. `node scripts/db-ops.mjs check-install --role prod`: "The installation is complete and matches its set." If the
   install stopped half way (a closed terminal, a full disk), this names what is missing; fix the cause and run the
   same `install` again, it finishes the work (it takes over the lock the cut-off run left, see "Backups"). No
   copy is made until it is complete. With many photos run `install` under `nohup` (see "Backups").
5. **Before the site opens for everyone:** `node scripts/admin-user.mjs list`, and repeat the switch-offs and password
   changes made after the copy's date (the copy brings back the old passwords); change `SESSION_SECRET` (Setup Node.js
   App → the site → its variables; a new value from
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`, never the other site's value).
   **A copy made before a database upgrade has no new tables:** run `npm run db:migrate` now, before Start App; the
   installation check does not notice their absence.
6. If the photos came back into an empty or incomplete folder from a copy made **before the clean-up of shooting
   places**, run that clean-up again (first only the report, then the clean-up, see "Shooting places in old photos").
   It needs a `backup-` copy made that day, which only the previous db-ops makes (this one makes `manual-` copies):
   `mkdir -p ~/db-ops-previous && git show 8328a3f:scripts/db-ops.mjs > ~/db-ops-previous/db-ops.mjs`, then
   `node ~/db-ops-previous/db-ops.mjs backup --role prod` and `verify` it. Putting such a copy back over cleaned
   photos does not happen: `install` refuses ("exists with other content").
7. Start App.
- **Code and packages together**: `git checkout <commit before the deploy> && npm install`, then a copy with the
  db-ops of that commit (`node scripts/db-ops.mjs backup --role prod`; after the checkout it is the previous one, and
  the previous build accepts only a copy of its own kind less than two hours old), then the build as in "Building"
  (`nohup`, nothing else building, with `BUILD_HEAP_MB=1536`). The build prints a commit from `HEAD@{1}`,
  which any later git command moves: note `git rev-parse HEAD` before `git pull` and use that one. If that commit's
  db-ops has no `nightly` (before database 1.0.0), remove the site's nightly line from the crontab the safe way
  ("Schedule"). Later back with `git checkout <the branch the build came from>` (the build names it).

## When the site misbehaves

Where to look:

- **Requests with time and status:** `~/access-logs/<domain>-ssl_log` (table above). *Checked 2026-12-15:* these files
  hold only the time since cPanel last archived the statistics (that day); the month so far is in
  `~/logs/<domain>-ssl_log-<Mon>-<Year>.gz` (read with `zcat`). For example, everything one address sent around a time:
  `grep -h '<IP>' ~/access-logs/afaolaine.lv* | awk '$4 >= "[24/Nov/2026:12:58:30" && $4 <= "[24/Nov/2026:12:59:30"'`.
- **Refusals by the web server:** cPanel → **Errors**.
- **Limits hit:** cPanel → **Resource Usage** (faults per hour).
- **The application's own errors:** the Passenger log (table above). Its lines have no time. Harmless repeats there:
  `The Server Reference ID did not match the expected format` (bots probing Next.js sites for an old vulnerability),
  `failed to get redirect response … fetch failed` (after an admin save the app cannot call itself on this host; the
  browser then loads the page itself). `The client reference manifest … does not exist`, `500.html ENOENT` and
  `i[a] is not a function` come from requests served while a new build was being installed.
- **A diagnostics archive** (the owner's screen «Diagnostika», see `docs/admin-tools.md`) builds a masked copy of the
  database and logs in a temporary folder `afa-diagnostika-*` of the system's temp directory (one older than an hour
  is a leftover and is removed). It needs free space of three times the database and log size plus 50 MB, and refuses
  a database over 200 MB (copy such a database from the server's files instead).
- To tell the site from the visitor's connection, request the page from the server itself
  (`curl -s -o /dev/null -w "%{http_code}\n" https://<domain>/`) while it fails in the browser.

### "404 This page could not be found" for everything, for about 30 seconds

*Checked 2026-11-24 on AFA.* The host's flood protection refuses every request from an address that sent too many
in a short time, for about 30 seconds (cPanel → Errors: `client denied by server configuration`). Apache's error page
for that refusal, `/403.shtml`, is passed to the Next.js app, which has no such page and answers 404. Signs: the page
source of the 404 contains `"403.shtml"`; the same page requested from the server answers 200; everyone behind the
same address sees the 404 at once, including on the public pages.

The trigger was the admin: Next.js prefetches every visible link and does it again after each save, so one save sent
about 40 requests within a second, and three or four saves in a row got the address blocked. Links therefore never prefetch.
On AFA every link, public pages included, is `AppLink` (`src/components/app-link.tsx`, `next/link` with
`prefetch={false}`) and a test keeps the code off plain `next/link`. The FK site has `AdminLink`
(`src/components/admin/admin-link.tsx`) for the admin only; its public pages still prefetch.

## Disk

*Checked 2026-11-23:* the shared volume has about 214 GB free (79% used); the account's home folder takes 29 GB. The
limit that matters is the number of files (see "Account limits").

## Account access and old folders

*Checked 2026-12-15.*

- **How the account is reached:** through cPanel with one admin login for the team. ssh from outside is closed by the
  host. `~/.ssh/authorized_keys` is empty on purpose (the previous list is kept next to it as
  `authorized_keys.bak-<date>`); the `.pub` files in `~/.ssh` are cPanel's key list and can be removed in cPanel →
  **Security → SSH Access**. Add a key only for a person who needs it, and say who it belongs to.
- **Contact address for account notices and password resets:** a mailbox outside the hosting (one on the account's own
  domains would be unreachable exactly when it is needed, and readable by whoever controls the account). The files
  `~/.cpanel/contactinfo` and `~/.contactemail` are stale copies; the real address is
  `uapi --output=jsonpretty Variables get_user_information` (`contact_email`; cut it after the `@` when pasting output).
- **Public folders of the domains** (`~/public_html`, `~/fkolaine.com`, `~/olainecup.lv`) hold only `.htaccess` (the
  Passenger settings of the site), `.well-known` (certificates) and `cgi-bin`. A file there named like a page
  (`robots.txt`, `index.php`) is served before the application and overrides it, so nothing else belongs in them.
- **Old sites:** until 2026-12-15 `~/public_html` held an old PHP site and a WordPress, `~/fkolaine.com` held leftovers
  of its own and `~/olainecup.lv` a WordPress. Their contents were moved, not deleted, to `~/quarantine-20261215`,
  `~/quarantine-fk-20261215` and `~/quarantine-olainecup-20261215` (mode 700, not served by the web server). Do not move
  anything back or run it. The old PHP site's media folder `files` (about 20 GB: gallery, news, player photos) is in the
  first one and exists nowhere else, so copy it off the host before anything is deleted. The quarantines are removed
  only on the owner's command, after the owner and the FK developer agree.
- **The host's malware scanner** (files `~/.imunify_*`) appears to run on the account and may empty or rewrite
  suspicious files by itself; do not read a changed date on an old file as a person's work.
