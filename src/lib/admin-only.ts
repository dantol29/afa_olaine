// "Admin only" maintenance mode: while SITE_ADMIN_ONLY=1, only a signed-in admin sees the site. Guests get a
// plain 503 page on every address except the login page and the files it needs; scheduled-sync addresses get
// 503 even with a session (sync then runs only from the admin buttons). Decided in src/proxy.ts before any
// database access, so it also works while the database is missing. Nothing here may import the database.

import { PAGE_COLOUR, STANDALONE_TEXT_MUTED_COLOUR } from "./colours";

/** Environment variable that turns the mode on; any value other than "1" leaves it off. */
export const ADMIN_ONLY_VARIABLE = "SITE_ADMIN_ONLY";

export const LOGIN_PATH = "/admin/login";

/** Public files the login page shows (src/components/admin/admin-login-view.tsx); images are served unoptimized. */
const LOGIN_PAGE_FILES = new Set(["/match-stadium.jpg", "/hero-logo.png"]);

export function isAdminOnlyMode(env: Record<string, string | undefined> = process.env): boolean {
  return env[ADMIN_ONLY_VARIABLE] === "1";
}

/** Addresses a guest may still open in admin-only mode: the login page (and its form post) and its files. */
export function isOpenToGuests(pathname: string): boolean {
  return pathname === LOGIN_PATH || pathname.startsWith("/_next/static/") || LOGIN_PAGE_FILES.has(pathname);
}

/** Scheduled-sync addresses: closed in admin-only mode for everyone. */
export function isScheduledSyncPath(pathname: string): boolean {
  return pathname === "/api/cron" || pathname.startsWith("/api/cron/");
}

const MAINTENANCE_HTML = `<!doctype html>
<html lang="lv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Apkope — AFA Olaine</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: ${PAGE_COLOUR}; color: white;
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif; text-align: center; }
  main { padding: 2rem; max-width: 32rem; }
  h1 { font-size: 1.75rem; margin: 0 0 0.75rem; }
  p { margin: 0; color: ${STANDALONE_TEXT_MUTED_COLOUR}; line-height: 1.5; }
</style>
</head>
<body>
<main>
<h1>Apkope</h1>
<p>AFA Olaine mājaslapā notiek apkopes darbi. Lūdzu, ienāciet nedaudz vēlāk.</p>
</main>
</body>
</html>
`;

/** How long a client should wait before retrying, in seconds. */
const RETRY_AFTER_SECONDS = 600;

/** The 503 "Apkope" page: plain HTML, no site layout and no database. */
export function maintenanceResponse(): Response {
  return new Response(MAINTENANCE_HTML, {
    status: 503,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": String(RETRY_AFTER_SECONDS),
    },
  });
}
