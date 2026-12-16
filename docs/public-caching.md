# Public data caching

Public news lists/details, related articles, player rosters, coaches, academy
teams, partners, published custom pages, league metadata, and footer settings
use Next's data cache with a 60-second revalidation interval. React also dedupes
repeated reads within one render.

Cache keys include a version prefix (`afa-public-vN` in `src/lib/public-data-cache.ts`), the data query, its arguments,
and a hashed database scope. Bump the prefix when the shape of cached data changes, because the data cache survives
builds and would otherwise serve the old shape. On the host, `build:hosting` carries only the webpack cache into the
new `.next`, so the data cache may start empty after such a build (not checked).

The current prefix is `afa-public-v8`: with it article lists no longer carry the text, and a hidden author is left out of
the public data.

All these reads use `afa-public-content`. Relevant admin save/delete actions
call `updateTag` after a successful mutation so the next read fetches fresh data.
A sync run that changed data expires the same tag when it ends.

Admin pages render on every request and forms/lists read the database directly.
The admin partner list has a
separate uncached reader because it formerly shared its getter with the footer.
Game/training schedule queries remain fresh.

External LFF HTML and YouTube fetches retain their existing hourly cache.
The home page, a news page, an event page, `sitemap.xml` and `feed.xml` set `revalidate = 3600`: Next may keep their
rendered result for up to an hour, separately from the 60-second data cache. A save in the admin drops `/`,
`/feed.xml` and `/sitemap.xml` at once (`PAGES_AFTER_WRITE`, `src/lib/write/audit-write.ts`); a news or an event page is
not in that list, so it can show the old text until its hour is over (not checked on the live site). Admin pages
explicitly opt out of pre-rendering. Cache Components are not enabled.
The page of one game (`/speles/<id>`, opened from the admin) is `force-dynamic`: it is read on every request, so a
protocol entered by hand shows at once; few people open it.
No migration or environment configuration is required; build/restart through
the usual deployment process to apply it.

Local verification used a production server and an isolated database copy:
public settings stayed cached after a direct database change, the admin read
showed that change immediately, saving through the actual admin Server Action
immediately refreshed public settings.
