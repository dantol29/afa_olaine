import { type NextRequest, NextResponse } from "next/server";

import { db } from "@/db/client";
import { decideAccess } from "@/lib/admin-access";
import { LOGIN_PATH } from "@/lib/admin-only";
import { loadAdminUser } from "@/lib/admin-user-lookup";
import { SESSION_COOKIE_NAME, sessionCookieOptions, verifySessionToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

// A page that goes on by itself, not a 3xx. Next fetches the target of a redirect from a Server Action itself and
// follows a 3xx there: the browser would never call this address, keep the cookie and show the login form under it,
// where sending the form fails. A page that is not Next's own makes the browser open the address itself.
const TO_LOGIN = `<!doctype html><html lang="lv"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${LOGIN_PATH}">
<title>AFA Olaine</title></head><body><a href="${LOGIN_PATH}">Ielogoties</a></body></html>`;

/**
 * Where a guard sends a session that no longer counts (switched off, reset, password changed elsewhere): a page cannot
 * remove a cookie while it renders, this can. A session that still counts is left alone, so another site linking here
 * signs nobody out. Goes on to the login page, which redirects nobody, so there is no loop.
 */
export async function GET(request: NextRequest) {
  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  const user = session ? await loadAdminUser(db, session.userId) : null;
  const response = new NextResponse(TO_LOGIN, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  if (decideAccess(session, user, "password") !== "allow") {
    response.cookies.set(SESSION_COOKIE_NAME, "", { ...sessionCookieOptions(), maxAge: 0 });
  }
  return response;
}
